import { readFile } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Payload } from 'payload'
import { prototypeArchive } from '../../src/lib/content/prototype'
import { homeWorkFields } from '../../src/lib/content/home'
import { entryCollections, type ArchiveEntry, type ArchiveImage } from '../../src/lib/content/types'
import { IntentLog, collectFailures, type ImportFailure } from './import-intents'

// HIY-134：前台按原样渲染 credit（DC-010），导入不再写入。归属靠 filename + copyright（前台不渲染）。
// 旧占位值只用来认出此前导入的记录，不再写库。
export const LEGACY_IMPORT_CREDIT = 'MoDao design export'
export const IMPORT_COPYRIGHT = 'Local demonstration only'

// A19：设计样本的出版物图集按 Media.gallerySection 的固定小标题白名单写入新字段；
// 空值或未识别区块沿用旧前台口径归入「内页」。
const publicationSectionFields = [
  ['unfoldImages', ['展开', '展开状态', 'unfold', 'spread']],
  ['contentsImages', ['目录', 'contents']],
  ['insidePagesImages', ['内页', 'inside pages', 'inside page']],
  ['publicationInfoImages', ['末页', 'closing pages', 'closing page', '出版信息', 'publication information']],
] as const
const publicationBackCoverKeys = ['封底', 'back cover'] as const

function publicationSections(images: ArchiveImage[], remaining: number[]) {
  const groups: Record<(typeof publicationSectionFields)[number][0], number[]> = {
    unfoldImages: [], contentsImages: [], insidePagesImages: [], publicationInfoImages: [],
  }
  let backCover: number | undefined
  for (const [index, id] of remaining.entries()) {
    const normalized = (images[index + 1]?.section ?? '').trim().toLowerCase()
    const matched = publicationSectionFields.find(([, keys]) => (keys as readonly string[]).includes(normalized))
    if (matched) groups[matched[0]].push(id)
    else if ((publicationBackCoverKeys as readonly string[]).includes(normalized)) backCover = id
    else groups.insidePagesImages.push(id)
  }
  return { ...groups, ...(backCover !== undefined ? { backCover } : {}) }
}

function imageName(image: ArchiveImage): string {
  return image.url.split('/').at(-1) ?? ''
}

// 图片导入的写库操作集（HIY-70 B3）：抽出接口以便故障注入测试替换 create/update。
export type MediaOps = {
  findExisting: (filename: string) => Promise<{ id: number; credit?: string | null; copyright?: string | null } | undefined>
  create: (input: { data: { alt: string; gallerySection?: string; copyright: string }; file: { data: Buffer; mimetype: string; name: string; size: number } }) => Promise<{ id: number }>
  update: (id: number, data: { alt: string; gallerySection?: string }) => Promise<void>
  readAlt: (id: number) => Promise<string | null | undefined>
}

// 归属判定：copyright 是导入标记，且 credit 为空或旧占位值（有人工署名即视为已接手）。
// 只命中一部分标记按歧义处理，一项都没有按同名冲突处理；两者都拒绝自动补写。
function ownership({ credit, copyright }: { credit?: string | null; copyright?: string | null }): 'owned' | 'ambiguous' | 'foreign' {
  const marked = copyright === IMPORT_COPYRIGHT
  if (marked && (!credit || credit === LEGACY_IMPORT_CREDIT)) return 'owned'
  return marked || credit === LEGACY_IMPORT_CREDIT ? 'ambiguous' : 'foreign'
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

// 意图落盘：任何写库之前先记录；落盘失败记入失败汇总后**必须重新抛错**（保留原 code）——
// 不满足「意图落盘后才 create」时不得继续写库，更不得返回成功 ID（HIY-70 复审 P1）。
function recordIntent(
  intents: IntentLog, failures: (failure: ImportFailure) => void,
  filename: string, stage: Parameters<IntentLog['record']>[1], id?: number,
): void {
  try {
    intents.record(filename, stage, id)
  } catch (error) {
    failures({ filename, stage: 'intent-log', id, code: errorCode(error), message: message(error) })
    throw error
  }
}

async function fillZhAlt(
  ops: MediaOps, intents: IntentLog, failures: (failure: ImportFailure) => void,
  filename: string, id: number, zhAlt: string, zhSection?: string,
): Promise<void> {
  try {
    await ops.update(id, zhSection == null ? { alt: zhAlt } : { alt: zhAlt, gallerySection: zhSection })
  } catch (error) {
    failures({ filename, stage: 'created', id, locale: 'zh', code: errorCode(error), message: message(error) })
    throw error
  }
  recordIntent(intents, failures, filename, 'zh-written', id)
  let alt: string | null | undefined
  try {
    alt = await ops.readAlt(id)
  } catch (error) {
    failures({ filename, stage: 'zh-written', id, locale: 'zh', code: errorCode(error), message: message(error) })
    throw error
  }
  if (alt == null || alt === '') {
    const error = new Error(`zh alt read-back empty for ${filename}`)
    failures({ filename, stage: 'zh-written', id, locale: 'zh', message: error.message })
    throw error
  }
  recordIntent(intents, failures, filename, 'verified', id)
}

// 单张图片的幂等导入（HIY-70 B3）。状态机 pending-create → created → zh-written → verified，
// 只有 verified 终结意图；任何阶段失败都记录到 onFailure 并抛错——不返回成功 ID、
// 不进入 mediaIds 缓存、不向条目传播。素材归属见 ownership()，歧义拒绝并报人工。
export async function importImageWithOps(
  ops: MediaOps, intents: IntentLog, en: ArchiveImage, zh: ArchiveImage,
  onFailure: (failure: ImportFailure) => void = () => {},
): Promise<number> {
  const filename = `modao-local-${imageName(en)}.webp`
  let existing: Awaited<ReturnType<MediaOps['findExisting']>>
  try {
    existing = await ops.findExisting(filename)
  } catch (error) {
    onFailure({ filename, stage: 'lookup', code: errorCode(error), message: message(error) })
    throw error
  }
  if (existing) {
    const owner = ownership(existing)
    if (owner !== 'owned') {
      const error = new Error(owner === 'ambiguous'
        ? `ambiguous ownership markers for ${filename}`
        : `filename conflict: ${filename} exists without import markers`)
      onFailure({ filename, stage: 'ownership', id: existing.id, message: error.message })
      throw error
    }
    if (intents.lastStage(filename) !== 'verified') {
      let alt: string | null | undefined
      try {
        alt = await ops.readAlt(existing.id)
      } catch (error) {
        onFailure({ filename, stage: 'lookup', id: existing.id, locale: 'zh', code: errorCode(error), message: message(error) })
        throw error
      }
      if (alt == null || alt === '') {
        recordIntent(intents, onFailure, filename, 'created', existing.id)
        await fillZhAlt(ops, intents, onFailure, filename, existing.id, zh.alt)
      } else {
        recordIntent(intents, onFailure, filename, 'verified', existing.id)
      }
    }
    return existing.id
  }
  recordIntent(intents, onFailure, filename, 'pending-create')
  let id: number
  try {
    const data = await readFile(join('tests/fixtures/prototype', `${imageName(en)}.webp`))
    const doc = await ops.create({
      data: { alt: en.alt, gallerySection: en.section, copyright: IMPORT_COPYRIGHT },
      file: { data, mimetype: 'image/webp', name: filename, size: data.length },
    })
    id = doc.id
  } catch (error) {
    onFailure({ filename, stage: 'pending-create', code: errorCode(error), message: message(error) })
    throw error
  }
  recordIntent(intents, onFailure, filename, 'created', id)
  // 新建路径保留原有行为连同 zh gallerySection 一起写；幂等补写路径只补 alt（范围边界见方案 B3）
  await fillZhAlt(ops, intents, onFailure, filename, id, zh.alt, zh.section)
  return id
}

// 重启恢复（HIY-70 B3）：扫描所有未达 verified 的意图，逐一按 filename 核实库中实际记录。
// pending-create 也先查库（create 可能已提交但响应丢失）：无记录保留待建、有记录按正常
// 恢复流程补齐或 verified、归属不明或来源未知一律报人工。不自动删除任何媒体。
export async function recoverUnverifiedImages(
  ops: MediaOps, intents: IntentLog, zhByFilename: Map<string, string>,
  onFailure: (failure: ImportFailure) => void = () => {},
): Promise<{ filename: string; action: 'filled' | 'verified' | 'left-pending' | 'reported' }[]> {
  const results: { filename: string; action: 'filled' | 'verified' | 'left-pending' | 'reported' }[] = []
  for (const intent of intents.unverified()) {
    let existing: Awaited<ReturnType<MediaOps['findExisting']>>
    try {
      existing = await ops.findExisting(intent.filename)
    } catch (error) {
      onFailure({ filename: intent.filename, stage: 'lookup', id: intent.id, code: errorCode(error), message: message(error) })
      results.push({ filename: intent.filename, action: 'reported' })
      continue
    }
    if (!existing) { results.push({ filename: intent.filename, action: 'left-pending' }); continue }
    if (ownership(existing) !== 'owned') {
      onFailure({ filename: intent.filename, stage: 'ownership', id: existing.id, message: `unverified intent on unowned doc ${intent.filename}` })
      results.push({ filename: intent.filename, action: 'reported' })
      continue
    }
    const zhAlt = zhByFilename.get(intent.filename)
    if (zhAlt == null) {
      onFailure({ filename: intent.filename, stage: intent.stage, id: existing.id, message: `unknown import source for ${intent.filename}` })
      results.push({ filename: intent.filename, action: 'reported' })
      continue
    }
    let alt: string | null | undefined
    try {
      alt = await ops.readAlt(existing.id)
    } catch (error) {
      onFailure({ filename: intent.filename, stage: 'lookup', id: existing.id, locale: 'zh', code: errorCode(error), message: message(error) })
      results.push({ filename: intent.filename, action: 'reported' })
      continue
    }
    if (alt == null || alt === '') {
      await fillZhAlt(ops, intents, onFailure, intent.filename, existing.id, zhAlt)
      results.push({ filename: intent.filename, action: 'filled' })
    } else {
      recordIntent(intents, onFailure, intent.filename, 'verified', existing.id)
      results.push({ filename: intent.filename, action: 'verified' })
    }
  }
  return results
}

function mediaOps(cms: Payload): MediaOps {
  return {
    findExisting: async (filename) => {
      const { docs } = await cms.find({ collection: 'media', where: { filename: { equals: filename } }, limit: 1, depth: 0 })
      const doc = docs[0]
      return doc && { id: doc.id, credit: doc.credit, copyright: doc.copyright }
    },
    create: async (input) => {
      const doc = await cms.create({ collection: 'media', locale: 'en', data: input.data, file: input.file })
      return { id: doc.id }
    },
    update: async (id, data) => {
      await cms.update({ collection: 'media', id, locale: 'zh', data })
    },
    readAlt: async (id) => {
      const doc = await cms.findByID({ collection: 'media', id, locale: 'zh', fallbackLocale: false, depth: 0 })
      return (doc as { alt?: string | null }).alt
    },
  }
}

function openIntentLog(): IntentLog {
  const path = process.env.IMPORT_INTENT_LOG ?? resolve('data/import-intents.jsonl')
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  return new IntentLog(path)
}

function zhAltByFilename(): Map<string, string> {
  const zh = prototypeArchive('zh', { includeTestExamples: false })
  const map = new Map<string, string>()
  const collect = (image: ArchiveImage | null | undefined) => {
    if (image) map.set(`modao-local-${imageName(image)}.webp`, image.alt)
  }
  for (const entry of zh.entries) for (const image of entry.images) collect(image)
  collect(zh.portrait)
  collect(zh.featuredPortrait)
  collect(zh.studioLogo)
  for (const image of zh.aboutPhotos ?? []) collect(image)
  for (const image of zh.collectionPhotos ?? []) collect(image)
  return map
}

async function importImage(cms: Payload, en: ArchiveImage, zh: ArchiveImage, intents: IntentLog, onFailure: (failure: ImportFailure) => void): Promise<number> {
  return importImageWithOps(mediaOps(cms), intents, en, zh, onFailure)
}

export function plainTextBody(paragraphs: string[]) {
  return {
    root: {
      type: 'root',
      children: paragraphs.map((text) => ({
        type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
        children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
      })),
      direction: null,
      format: '' as const,
      indent: 0,
      version: 1,
    },
  }
}

type QuoteWording = { text?: string | null; author?: string | null }

// 复用已有金句要求中英正文与署名全部一致（HIY-127）；空值与未填视为相同。
// record 是 locale: 'all' 查出的记录，text / author 为 { en, zh }。
export function isSameQuote(
  record: { text?: unknown; author?: unknown }, english: QuoteWording, chinese: QuoteWording | undefined,
): boolean {
  const saved = (field: unknown, language: 'en' | 'zh') =>
    (field as Partial<Record<'en' | 'zh', string | null>> | null | undefined)?.[language] ?? ''
  return ([['en', english], ['zh', chinese]] as const).every(([language, wording]) =>
    saved(record.text, language) === (wording?.text ?? '') && saved(record.author, language) === (wording?.author ?? ''))
}

export async function importLocalDesign(cms: Payload) {
  const en = prototypeArchive('en', { includeTestExamples: false })
  const zh = prototypeArchive('zh', { includeTestExamples: false })
  const intents = openIntentLog()
  const failures: ImportFailure[] = []
  const onFailure = collectFailures(failures)
  const reportFailure = (failure: ImportFailure) => {
    onFailure(failure)
    console.error(`[import] ${failure.stage} ${failure.filename}${failure.id != null ? ` #${failure.id}` : ''}: ${failure.message}`)
  }
  // 重启恢复（HIY-70 B3）：先处理上次未达 verified 的意图，再进入正常导入流程
  const recovered = await recoverUnverifiedImages(mediaOps(cms), intents, zhAltByFilename(), reportFailure)
  for (const { filename, action } of recovered) console.error(`[import] recovered ${filename}: ${action}`)
  const localizedWorks = new Map(zh.entries.map((entry) => [entry.slug, entry]))
  const mediaIds = new Map<string, number>()
  const entryIds = new Map<string, number>()
  const genres = new Map<string, number>()
  let created = 0

  async function saveImage(image: ArchiveImage, translated: ArchiveImage): Promise<number> {
    const name = imageName(image)
    const id = mediaIds.get(name) ?? await importImage(cms, image, translated, intents, onFailure)
    mediaIds.set(name, id)
    return id
  }

  for (const term of en.terms.genre) {
    const { docs: [existing] } = await cms.find({
      collection: 'taxonomyTerms', where: { and: [{ kind: { equals: 'genre' } }, { slug: { equals: term.slug } }] },
      limit: 1, depth: 0,
    })
    if (existing) {
      genres.set(term.slug, existing.id)
      continue
    }
    const createdTerm = await cms.create({
      collection: 'taxonomyTerms', locale: 'en', data: { ...term, kind: 'genre' },
    })
    const translated = zh.terms.genre.find(({ slug }) => slug === term.slug)
    if (translated) await cms.update({
      collection: 'taxonomyTerms', id: createdTerm.id, locale: 'zh', data: { name: translated.name },
    })
    genres.set(term.slug, createdTerm.id)
  }

  async function saveEntry(entry: ArchiveEntry) {
    const localized = localizedWorks.get(entry.slug)
    if (!localized) throw new Error(`Missing Chinese sample: ${entry.slug}`)
    const collection = entryCollections[entry.type]
    const { docs: [existing] } = await cms.find({
      collection, where: { slug: { equals: entry.slug } }, limit: 1, depth: 0,
    })
    if (existing) {
      if (existing._status === 'published') entryIds.set(entry.slug, existing.id)
      return
    }
    const images: number[] = []
    for (const [index, image] of entry.images.entries()) {
      images.push(await saveImage(image, localized.images[index] ?? image))
    }
    const [first, ...remaining] = images
    const data = { title: entry.title, slug: entry.slug, summary: entry.summary, baseLocale: 'zh' as const }
    const genre = (entry.genre ?? []).flatMap((slug) => {
      const id = genres.get(slug)
      return id === undefined ? [] : [id]
    })
    const artworkIds = en.entries.flatMap((work) => {
      const id = work.type === 'artwork' ? entryIds.get(work.slug) : undefined
      return id === undefined ? [] : [id]
    })
    const options = { draft: true, locale: 'en' } as const

    const createDraft = async () => {
      switch (entry.type) {
        case 'artwork':
          return cms.create({ ...options, collection: 'artworks', data: {
            ...data, genre, images, displayOrder: entry.displayOrder,
            body: entry.body ?? (entry.summary ? plainTextBody([entry.summary]) : undefined),
          } })
        case 'exhibition':
          return cms.create({ ...options, collection: 'exhibitions', data: {
            ...data, body: entry.body ?? plainTextBody([entry.summary ?? '']), startDate: entry.date, endDate: entry.details?.[2], venue: entry.details?.[0],
            curators: entry.details?.[1], poster: first, gallery: remaining, artworks: artworkIds.slice(0, 8),
          } })
        case 'article':
          // A16 后正文必填：示例文章没有正文时以摘要文本成文（与线上摘要并入正文迁移同规则）。
          return cms.create({ ...options, collection: 'articles', data: {
            ...data, author: entry.author, type: entry.category === 'news' ? 'news' : 'literature',
            body: entry.body ?? (entry.summary ? plainTextBody([entry.summary]) : undefined),
          } })
        case 'publication':
          return cms.create({ ...options, collection: 'publications', data: { ...data, cover: first, ...publicationSections(entry.images, remaining) } })
        case 'biography':
          return cms.create({ ...options, collection: 'biographyEvents', data: {
            ...data, dateValue: entry.date, datePrecision: 'year',
          } })
      }
    }
    const doc = await createDraft()
    await cms.update({
      collection, id: doc.id, locale: 'zh', draft: true,
      data: {
        title: localized.title, summary: localized.summary,
        ...(entry.type === 'artwork'
          ? { body: localized.body ?? (localized.summary ? plainTextBody([localized.summary]) : undefined) }
          : {}),
        ...(entry.type === 'article'
          ? { author: localized.author, body: localized.body ?? (localized.summary ? plainTextBody([localized.summary]) : undefined) }
          : {}),
        ...(entry.type === 'exhibition' ? { body: localized.body ?? plainTextBody([localized.summary ?? '']), venue: localized.details?.[0], curators: localized.details?.[1] } : {}),
      },
    })
    await cms.update({ collection, id: doc.id, locale: 'en', publishAllLocales: true, data: { _status: 'published' } })
    entryIds.set(entry.slug, doc.id)
    created++
  }

  for (const entry of en.entries) await saveEntry(entry)

  const idsFor = (slugs: string[] = []) => slugs.flatMap((slug) => {
    const id = entryIds.get(slug)
    return id === undefined ? [] : [id]
  })
  async function saveQuotes(): Promise<number[]> {
    const ids: number[] = []
    for (const [index, quote] of (en.featuredQuotes ?? []).entries()) {
      const sourceArticle = entryIds.get(quote.key)
      const { docs: [existing] } = await cms.find({
        collection: 'quotes', where: { sourceArticle: { equals: sourceArticle ?? 0 } }, limit: 1, depth: 0,
      })
      if (existing) {
        ids.push(existing.id)
        continue
      }
      const translated = zh.featuredQuotes?.[index]
      const doc = await cms.create({
        collection: 'quotes', locale: 'en', draft: true, data: { text: quote.text, author: quote.author, sourceArticle },
      })
      await cms.update({
        collection: 'quotes', id: doc.id, locale: 'zh',
        data: { text: translated?.text, author: translated?.author, _status: 'published' },
      })
      ids.push(doc.id)
    }
    return ids
  }

  const portrait = en.portrait && zh.portrait && await saveImage(en.portrait, zh.portrait)
  const featuredPortrait = en.featuredPortrait && zh.featuredPortrait && await saveImage(en.featuredPortrait, zh.featuredPortrait)
  const photos: number[] = []
  for (const [index, image] of (en.aboutPhotos ?? []).entries()) {
    photos.push(await saveImage(image, zh.aboutPhotos?.[index] ?? image))
  }
  const collectionPhotos: number[] = []
  for (const [index, image] of (en.collectionPhotos ?? []).entries()) {
    collectionPhotos.push(await saveImage(image, zh.collectionPhotos?.[index] ?? image))
  }
  const logo = en.studioLogo && zh.studioLogo && await saveImage(en.studioLogo, zh.studioLogo)

  async function saveAboutQuotes(): Promise<number[]> {
    const ids: number[] = []
    const { docs: published } = await cms.find({ collection: 'quotes', locale: 'all', fallbackLocale: false, depth: 0, limit: 0 })
    for (const [index, quote] of (en.aboutQuotes ?? []).entries()) {
      const translated = zh.aboutQuotes?.[index]
      const record = published.find((doc) => isSameQuote(doc, quote, translated))
      if (record) {
        ids.push(record.id)
        continue
      }
      const doc = await cms.create({ collection: 'quotes', locale: 'en', draft: true, data: { text: quote.text, author: quote.author } })
      await cms.update({
        collection: 'quotes', id: doc.id, locale: 'zh',
        data: { text: translated?.text, author: translated?.author, _status: 'published' },
      })
      ids.push(doc.id)
    }
    return ids
  }
  const aboutQuoteIds = await saveAboutQuotes()

  const home = await cms.findGlobal({ slug: 'homePage', depth: 0 })
  const hasWorks = Object.values(homeWorkFields).some((field) => home[field]?.length)
  if (!home.featuredArtwork || !hasWorks || !home.featuredPortrait || !home.featuredExhibitions?.length || !home.quotes?.length || !home.studioLogo) {
    await cms.updateGlobal({ slug: 'homePage', data: {
      featuredArtwork: home.featuredArtwork ?? entryIds.get(en.featured ?? ''),
      ...(!hasWorks && {
        figureWorks: idsFor(en.homeWorks?.figure), abstractWorks: idsFor(en.homeWorks?.abstract),
        landscapeWorks: idsFor(en.homeWorks?.landscape), otherWorks: idsFor(en.homeWorks?.other),
      }),
      featuredPortrait: home.featuredPortrait ?? featuredPortrait,
      featuredExhibitions: home.featuredExhibitions?.length ? home.featuredExhibitions : idsFor(en.featuredExhibitions),
      quotes: home.quotes?.length ? home.quotes : await saveQuotes(),
      studioLogo: home.studioLogo ?? logo,
      _status: 'published',
    } })
  }

  for (const [locale, info] of [['en', en], ['zh', zh]] as const) {
    const query = { locale, fallbackLocale: false, depth: 0 } as const
    const localizedHome = await cms.findGlobal({ slug: 'homePage', ...query })
    if (localizedHome.introduction == null || localizedHome.introduction === info.bioText) {
      await cms.updateGlobal({
        slug: 'homePage', locale, data: {
          introduction: info.homeIntro ?? info.intro,
          _status: 'published',
        },
      })
    }
    const about = await cms.findGlobal({ slug: 'aboutPage', ...query })
    if (about.biography == null || !about.photos?.length) {
      await cms.updateGlobal({
        slug: 'aboutPage', locale, data: {
          title: about.title ?? (locale === 'zh' ? '余友涵' : 'Yu Youhan'),
          biography: about.biography ?? (info.bioText ? plainTextBody([info.bioText]) : undefined),
          quotes: about.quotes?.length ? about.quotes : aboutQuoteIds,
          portrait: about.portrait ?? portrait,
          photos: about.photos?.length ? about.photos : photos,
          collectionPhotos: about.collectionPhotos?.length ? about.collectionPhotos : collectionPhotos,
        },
      })
    }
  }
  return created
}

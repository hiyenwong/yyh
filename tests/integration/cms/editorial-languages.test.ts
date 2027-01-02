import { manageableKeys } from '../../../src/access/collection-keys'
import { sql } from '@payloadcms/db-sqlite'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { GET as getTimeline } from '../../../src/app/(frontend)/api/timeline/route'
import sitemap from '../../../src/app/sitemap'
import { entryLanguages, getArchive } from '../../../src/lib/content/archive'
import type { LanguageStatus } from '../../../src/lib/content/languages'
import { searchArchive } from '../../../src/lib/content/search'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'
import { bilingual } from '../../unit/mode'

let cms: Payload
let image: number
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin
const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#777' } }).png().toBuffer()
  image = (await cms.create({ collection: 'media', locale: 'en', data: { alt: 'Plate', credit: 'Studio', copyright: 'Studio' }, file: { data, mimetype: 'image/png', name: 'plate.png', size: data.length } })).id
  const account = { email: 'editorial@example.test', password: 'long-enough-password' }
  token = (await createAndLoginMfaUser(cms, { ...account, role: 'editor', assignedCollections: [...manageableKeys] })).token
})
afterAll(async () => { await cms?.destroy() })

async function api(method: 'GET' | 'POST' | 'PATCH', path: string, { body, signedIn = true }: { body?: unknown; signedIn?: boolean } = {}) {
  const url = new URL(`/api${path}`, origin)
  const request = new Request(url, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Accept-Language': 'zh', Origin: origin, ...(signedIn && { Authorization: `JWT ${token}` }) },
  })
  const response = await { GET, POST, PATCH }[method](request, { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  return { status: response.status, json: await response.json() }
}

type Language = 'en' | 'zh'
type Data = Record<string, unknown>

// "needed" is what a language needs besides its title, "shared" a field both languages show.
// HIY-65：生平事件没有标题，发布条件就是日期与正文。
const types = [
  { collection: 'exhibitions', type: 'exhibition', route: 'exhibitions', needsTitle: true, needed: () => ({ poster: image, startDate: '2001-01-01', body: plainTextBody(['Preface']) }), missing: ['poster', 'startDate', 'body'],
    shared: { startDate: '1999-01-01' }, sharedDate: ['2001-01-01', '1999-01-01'] },
  { collection: 'articles', type: 'article', route: 'articles', needsTitle: true, needed: () => ({ body: plainTextBody(['中文正文']), publishedAt: '2001-01-01' }), missing: ['body'],
    shared: { publishedAt: '1999-01-01' }, sharedDate: ['2001-01-01', '1999-01-01'] },
  { collection: 'publications', type: 'publication', route: 'publications', needsTitle: true, needed: () => ({ publishedAt: '2001-01-01', isbn: '978-1-234-56789-7' }), missing: [],
    shared: { publishedAt: '1999-01-01' }, sharedDate: ['2001-01-01', '1999-01-01'] },
  { collection: 'biographyEvents', type: 'biography', route: 'timeline', needsTitle: false, needed: () => ({ dateValue: '2001', datePrecision: 'year', body: plainTextBody(['中文正文']) }), missing: ['dateValue', 'body'],
    shared: { dateValue: '1999' }, sharedDate: ['2001', '1999'] },
] as const

describe.each(types)('$collection', ({ collection, type, route, needsTitle, needed, missing, shared, sharedDate }) => {
  const own = (language: Language): Data => collection === 'articles'
    ? { body: plainTextBody([language === 'zh' ? '中文自己的正文' : 'Own English body']) }
    : collection === 'exhibitions'
      ? { body: plainTextBody([language === 'zh' ? '前言' : 'Preface']) }
      : collection === 'biographyEvents'
        ? { body: plainTextBody([language === 'zh' ? '自己的中文正文' : 'Own English body']) }
        : {}
  const create = async (slug: string, data: Data = {}) =>
    (await api('POST', `/${collection}?draft=true&locale=zh`, { body: { title: `${slug}中文`, slug: `${type}-${slug}`, ...needed(), ...(slug !== 'solo' && { isbn: undefined }), ...data } })).json.doc.id as number
  const save = (id: number, locale: Language, body: Data, draft: boolean) =>
    api('PATCH', `/${collection}/${id}?locale=${locale}${draft ? '&draft=true' : ''}`, { body: { ...body, _status: draft ? 'draft' : 'published' } })
  const publish = async (id: number, locale: Language, body: Data = {}) => {
    const { status, json } = await save(id, locale, body, false)
    expect(status, JSON.stringify(json)).toBe(200)
  }
  const draft = async (id: number, locale: Language, body: Data) => expect((await save(id, locale, body, true)).status).toBe(200)
  const takeDown = async (id: number, locale: Language) =>
    expect((await api('PATCH', `/${collection}/${id}?locale=${locale}`, { body: { _status: 'draft' } })).status).toBe(200)
  const languageStatus = async (id: number): Promise<LanguageStatus> => (await api('GET', `/${collection}/${id}/languages`)).json
  const shown = async (slug: string) => {
    const [en, zh] = await Promise.all((['en', 'zh'] as const).map(async (locale) =>
      (await getArchive(locale)).entries.find((entry) => entry.slug === `${type}-${slug}`)))
    return { en, zh }
  }

  it.runIf(bilingual)('publishes Chinese alone and keeps the English draft private everywhere', async () => {
    const id = await create('solo')
    await draft(id, 'en', { title: 'Secret title', summary: 'Secret summary', body: plainTextBody(['Secret body']) })
    await publish(id, 'zh')
    const { en, zh } = await shown('solo')
    expect(en).toBeUndefined()
    // A16 后文章摘要取自正文，HIY-62 后展览摘要取自前言，HIY-65 后生平摘要取自正文。
    expect(zh).toMatchObject(type === 'article' || type === 'biography'
      ? { title: 'solo中文', summary: '中文正文', body: plainTextBody(['中文正文']) }
      : type === 'exhibition'
        ? { title: 'solo中文', summary: 'Preface', body: plainTextBody(['Preface']) }
        : { title: 'solo中文', summary: undefined, body: null })
    expect(await entryLanguages({ type, slug: `${type}-solo` })).toEqual(['zh'])
    for (const locale of ['', 'locale=en', 'locale=zh', 'locale=all', 'locale=zh&fallback-locale=en', 'locale=all&draft=true']) {
      for (const path of [`/${collection}?${locale}`, `/${collection}/${id}?${locale}`]) {
        expect(JSON.stringify((await api('GET', path, { signedIn: false })).json), path).not.toContain('Secret')
      }
    }
    expect((await api('GET', `/${collection}?locale=zh&where[title.en][like]=Secret`, { signedIn: false })).status).toBe(400)
    for (const locale of ['en', 'zh'] as const) {
      expect((await searchArchive(locale, 'Secret', 1)).totalDocs).toBe(0)
      const timeline = await getTimeline(new Request(`${origin}/api/timeline?locale=${locale}&types=${type}&from=2001&to=2001`))
      expect(JSON.stringify(await timeline.json()).includes('solo中文')).toBe(locale === 'zh')
    }
    if (type !== 'biography') {
      const urls = (await sitemap()).map(({ url }) => url).filter((url) => url.endsWith(`/${route}/${type}-solo`))
      expect(urls).toEqual([expect.stringContaining('/zh/')])
    }
  })

  it('names what a language still needs and refuses to publish without it', async () => {
    const id = await create('gate', Object.fromEntries(Object.keys(needed()).map((path) => [path, null])))
    expect((await languageStatus(id)).languages).toMatchObject({
      zh: { missing: missing.map((path) => ({ path })) },
      en: { missing: [...(needsTitle ? ['title' as const] : []), ...missing].map((path) => ({ path })) },
    })
    if (missing.length) {
      const refused = await save(id, 'zh', {}, false)
      expect(refused.status).toBe(400)
      expect(refused.json.errors[0].data.errors).toMatchObject([{ path: missing[0] }])
    }
    await publish(id, 'zh', { ...needed(), isbn: undefined })
    // 有标题的类型缺英文标题被拒；生平事件（HIY-65，无标题）缺英文正文被拒。
    const enSave = await save(id, 'en', needsTitle ? own('en') : {}, false)
    expect(enSave.json.errors[0].data.errors).toMatchObject([needsTitle
      ? { path: 'title', message: '发布前请填写英文标题。' }
      : { path: 'body', message: '发布前请填写英文正文。' }])
    expect(await shown('gate')).toMatchObject({ en: undefined, zh: { title: 'gate中文' } })
  })

  it('takes down one language without publishing drafts that both share', async () => {
    const id = await create('shared')
    await publish(id, 'zh')
    await publish(id, 'en', { title: 'Shared', ...own('en') })
    await draft(id, 'zh', shared)
    expect((await languageStatus(id)).languages).toMatchObject({ zh: { hasChanges: true }, en: { hasChanges: true } })
    await takeDown(id, 'zh')
    expect(await shown('shared')).toMatchObject({ en: { title: 'Shared', date: sharedDate[0] }, zh: undefined })
    await publish(id, 'en')
    expect(await shown('shared')).toMatchObject({ en: { date: sharedDate[1] }, zh: undefined })
    await publish(id, 'zh')
    expect((await shown('shared')).zh).toMatchObject({ title: 'shared中文', date: sharedDate[1] })
  })

  it('asks for a review when the public original changes, and restores versions as drafts', async () => {
    const id = await create('review')
    await publish(id, 'zh')
    await publish(id, 'en', { title: 'Review', ...own('en') })
    await publish(id, 'zh', shared)
    expect((await languageStatus(id)).needsReview).toBe(false)
    await publish(id, 'zh', { body: plainTextBody(['新正文']) })
    expect((await languageStatus(id)).needsReview).toBe(true)
    expect((await api('POST', `/${collection}/${id}/translation-reviewed`)).status).toBe(200)
    expect((await languageStatus(id)).needsReview).toBe(false)

    const { docs } = await cms.findVersions({ collection, where: { parent: { equals: id } }, sort: 'createdAt', limit: 1 })
    expect((await api('POST', `/${collection}/versions/${docs[0].id}`)).status).toBe(200)
    expect((await shown('review')).zh?.body).toMatchObject({ root: {} })
    const restored = await cms.findByID({ collection, id, locale: 'zh', draft: true })
    if (collection === 'exhibitions') expect(restored.body).toEqual(plainTextBody(['Preface']))
    else expect(restored.body).toEqual(type === 'article' || type === 'biography' ? plainTextBody(['中文正文']) : null)
  })

  it('locks the address once public and keeps a duplicate private', async () => {
    const id = await create('copy', type === 'publication' ? { isbn: '978-0-306-40615-7' } : {})
    await publish(id, 'zh')
    await publish(id, 'en', { title: 'Copy', ...own('en') })
    expect((await save(id, 'zh', { slug: 'moved' }, true)).status).toBe(400)
    const { status, json } = await api('POST', `/${collection}/${id}/duplicate?locale=zh`, { body: { _status: 'draft' } })
    expect(status, JSON.stringify(json)).toBe(200)
    const copy = await cms.findByID({ collection, id: json.doc.id, locale: 'all', depth: 0 })
    expect(copy).toMatchObject({ _status: { en: 'draft', zh: 'draft' }, publishedOnce: null })
    if ('isbn' in copy) expect(copy.isbn).toBeNull()
  })

  it('refuses to create a public record in both languages at once', async () => {
    const body = {
      ...needed(), isbn: undefined,
      // locale=all 的创建按语言分键；正文是 localized 字段，单语言写法在这里不算数。
      ...(collection === 'exhibitions'
        ? { body: { en: plainTextBody(['Preface']), zh: plainTextBody(['前言']) } }
        : type === 'article' || type === 'biography'
          ? { body: { en: plainTextBody(['English body']), zh: plainTextBody(['中文正文']) } }
          : {}),
      title: { en: 'Both', zh: '双语' }, summary: { en: 'Text', zh: '文字' }, slug: `${type}-at-once`, _status: 'published',
    }
    expect((await api('POST', `/${collection}?locale=all`, { body })).status).toBe(400)
    expect((await api('POST', `/${collection}?locale=all&publishAllLocales=true`, { body })).status).toBe(201)
    expect(await shown('at-once')).toMatchObject({ en: { title: 'Both' }, zh: { title: '双语' } })
  })

  it('publishes and takes down several records in the language of the list', async () => {
    const ids = [await create('bulk-a'), await create('bulk-b')]
    const where = `where[id][in]=${ids.join(',')}`
    expect((await api('PATCH', `/${collection}?locale=zh&draft=true&${where}`, { body: { _status: 'published' } })).json.errors).toEqual([])
    expect(await shown('bulk-a')).toMatchObject({ en: undefined, zh: { title: 'bulk-a中文' } })
    expect((await api('PATCH', `/${collection}?locale=zh&${where}`, { body: { _status: 'draft' } })).json.errors).toEqual([])
    expect(await shown('bulk-b')).toEqual({ en: undefined, zh: undefined })
  })
})

it('shows a selected exhibition on the home page only in its published language', async () => {
  const { id } = await cms.create({ collection: 'exhibitions', locale: 'zh', draft: true, data: { title: '首页展览', body: plainTextBody(['前言']), slug: 'home-show', poster: image, startDate: '2003-01-01' } })
  await expect(cms.updateGlobal({ slug: 'homePage', data: { featuredExhibitions: [id], _status: 'published' } })).rejects.toThrow()
  await cms.update({ collection: 'exhibitions', id, locale: 'zh', data: { _status: 'published' } })
  await cms.updateGlobal({ slug: 'homePage', data: { featuredExhibitions: [id], _status: 'published' } })
  expect((await getArchive('zh')).featuredExhibitions).toEqual(['home-show'])
  expect((await getArchive('en')).featuredExhibitions).toEqual([])
})

it('searches the published exhibition preface while retaining private revisions and the original summary', async () => {
  const { id } = await cms.create({ collection: 'exhibitions', locale: 'en', draft: true, data: {
    title: 'Preface search exhibition', summary: 'retiredneedle', body: plainTextBody(['publicneedle']), poster: image, startDate: '2003-01-01',
  } })
  await cms.update({ collection: 'exhibitions', id, locale: 'zh', draft: true, data: { title: '前言搜索', body: plainTextBody(['中文前言']) } })
  await cms.update({ collection: 'exhibitions', id, locale: 'en', data: { _status: 'published' } })
  expect((await searchArchive('en', 'publicneedle', 1)).docs).toMatchObject([{ title: 'Preface search exhibition' }])
  expect((await searchArchive('en', 'retiredneedle', 1)).docs).toEqual([])
  await cms.update({ collection: 'exhibitions', id, locale: 'en', draft: true, data: { body: plainTextBody(['privateneedle']) } })
  await cms.update({ collection: 'exhibitions', id, locale: 'zh', data: { _status: 'published' } })
  expect((await searchArchive('en', 'privateneedle', 1)).docs).toEqual([])
  expect((await searchArchive('en', 'publicneedle', 1)).docs).toHaveLength(1)
  expect((await cms.findByID({ collection: 'exhibitions', id, locale: 'en', draft: true })).summary).toBe('retiredneedle')
  await cms.update({ collection: 'exhibitions', id, locale: 'en', data: { _status: 'published' } })
  expect((await searchArchive('en', 'privateneedle', 1)).docs).toHaveLength(1)
  expect((await searchArchive('en', 'publicneedle', 1)).docs).toEqual([])
})

it('accepts an article with only a body, and refuses one whose body has no words', async () => {
  const { id } = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '只有正文', body: plainTextBody(['']) } })
  await expect(cms.update({ collection: 'articles', id, locale: 'zh', data: { _status: 'published' } })).rejects.toMatchObject({ data: { errors: [{ path: 'body' }] } })
  await cms.update({ collection: 'articles', id, locale: 'zh', data: { body: plainTextBody(['正文']), _status: 'published' } })
  expect(await cms.findByID({ collection: 'articles', id, locale: 'zh', draft: false })).toMatchObject({ _status: 'published' })
})

it('still shows the stored summary of a legacy article whose body is blank (pre-merge data)', async () => {
  // A16 之后摘要不再是发布条件，published 记录都有正文；这条兜底只服务迁移前遗留数据，
  // 故直接造库内行（raw），不走 API。
  await run(`INSERT INTO articles (id, slug, base_locale, published_once) VALUES (9001, 'cleared', 'zh', 'zh')`)
  await run(`INSERT INTO articles_locales (title, summary, body, _locale, _parent_id, _status) VALUES ('清空正文', '摘要', NULL, 'zh', 9001, 'published')`)
  expect((await getArchive('zh')).entries.find(({ slug }) => slug === 'cleared')).toMatchObject({ summary: '摘要', body: null })
})

import { cache } from 'react'
import type { Locale } from '../../i18n/locale'
import { isBlank, languages as locales } from './languages'
import type { Artwork, Exhibition, Media, Publication, Quote, TaxonomyTerm, User } from '../../payload-types'
import { getPayloadClient } from '../payload/server'
import { formatDimensions } from './dimensions'
import { homeWorkFields } from './home'
import { articleByline, formatExhibitionDates, formatPublishedAt } from './dates'
import { excerptFromRichText } from './body-merge'
import {
  entryCollections, entryRoutes, type Archive, type ArchiveEntry, type ArchiveImage, type ArchiveQuote,
  type RelatedExhibition, type RelatedPublication,
} from './types'
import { siteBasePath, siteOrigin } from './metadata'
import { prototypeArchive } from './prototype'

export function images(...values: (number | Media | null | undefined)[]): ArchiveImage[] {
  return values.flatMap((value) => {
    if (!value || typeof value === 'number' || !value.url || !value.width || !value.height) return []
    const origin = siteOrigin()
    const basePath = siteBasePath()
    const url = new URL(value.sizes?.detail?.url ?? value.url, origin)
    const mediaPath = basePath && url.pathname.startsWith(`${basePath}/`) ? url.pathname.slice(basePath.length) : url.pathname
    if (url.origin !== origin || !mediaPath.startsWith('/api/media/file/')) return []
    return [{
      url: `${basePath}${mediaPath}`, alt: value.alt ?? '',
      width: value.sizes?.detail?.width ?? value.width,
      height: value.sizes?.detail?.height ?? value.height,
      caption: value.caption ?? undefined, credit: value.credit ?? undefined, section: value.gallerySection ?? undefined,
    }]
  })
}

function termSlugs(values: Artwork['genre']): string[] {
  return (values ?? []).flatMap((value) => typeof value === 'number' ? [] : [value.slug])
}

function termNames(values: Artwork['genre']): string[] {
  return (values ?? []).flatMap((value) => typeof value === 'number' ? [] : [value.name])
}

function publishedSlugs(values: (number | { _status?: string | null; slug: string })[] | null | undefined): string[] {
  return (values ?? []).flatMap((value) => typeof value !== 'number' && value._status === 'published' ? [value.slug] : [])
}

type Selected = (number | { id: number })[] | null | undefined

// Selected records are looked up among the published ones. In a draft preview Payload
// would otherwise return their unpublished versions.
function selectedSlugs(published: { id: number; slug: string }[], selected: Selected): string[] {
  const byId = new Map(published.map(({ id, slug }) => [id, slug]))
  return (selected ?? []).flatMap((value) => byId.get(typeof value === 'number' ? value : value.id) ?? [])
}

// The page fills a section by itself only when the editor selected nothing for it. A selection that
// is not public in this language stays an empty list, so nothing else takes its place.
function hasSelection(...lists: Selected[]): boolean {
  return lists.some((list) => Boolean(list?.length))
}

function compact(values: (string | null | undefined)[]): string[] {
  return values.filter((value): value is string => Boolean(value))
}

function nonEmpty(value?: string | null): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function isoDate(value?: string | null): string | undefined {
  const slice = value?.trim().slice(0, 10)
  return slice && /^\d{4}-\d{2}-\d{2}$/.test(slice) ? slice : undefined
}

function yearOf(value?: string | null): string | undefined {
  const match = value?.trim().match(/^(\d{4})/)
  return match ? match[1] : undefined
}

function relationIds(values: Selected): number[] {
  return (values ?? []).map((value) => typeof value === 'number' ? value : value.id)
}

function addReverseLink(map: Map<number, Set<number>>, key: number, id: number): void {
  let set = map.get(key)
  if (!set) {
    set = new Set<number>()
    map.set(key, set)
  }
  set.add(id)
}

function compareRelatedByYearDesc(
  left: { year?: string; title: string; slug: string },
  right: { year?: string; title: string; slug: string },
  locale: Locale,
): number {
  const leftHasYear = Boolean(left.year)
  const rightHasYear = Boolean(right.year)
  if (leftHasYear !== rightHasYear) return leftHasYear ? -1 : 1
  if (left.year && right.year && left.year !== right.year) return Number(right.year) - Number(left.year)
  return left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug)
}

function toRelatedExhibition(item: Exhibition): RelatedExhibition {
  const venue = nonEmpty(item.venue)
  const city = nonEmpty(item.city)
  const country = nonEmpty(item.country)
  const startDate = isoDate(item.startDate)
  const year = yearOf(item.startDate)
  return {
    slug: item.slug,
    title: item.title.trim(),
    ...(venue && { venue }),
    ...(city && { city }),
    ...(country && { country }),
    ...(startDate && { startDate }),
    ...(year && { year }),
  }
}

function toRelatedPublication(item: Publication): RelatedPublication {
  const publisher = nonEmpty(item.publisher)
  const place = nonEmpty(item.publicationPlace)
  const publishedAt = formatPublishedAt(item.publishedAt, item.publishedAtPrecision) ?? undefined
  const year = yearOf(publishedAt)
  return {
    slug: item.slug,
    title: item.title.trim(),
    ...(publisher && { publisher }),
    ...(place && { place }),
    ...(publishedAt && { publishedAt }),
    ...(year && { year }),
  }
}

function unionWorkSlugs(direct: Selected, reverse: Set<number> | undefined, worksById: Map<number, Artwork>): string[] {
  const seen = new Set<number>()
  const slugs: string[] = []
  for (const id of [...relationIds(direct), ...(reverse ?? [])]) {
    if (seen.has(id)) continue
    const work = worksById.get(id)
    if (!work) continue
    seen.add(id)
    slugs.push(work.slug)
  }
  return slugs
}

function selectedQuotes(quotes: Quote[], selected: (number | Quote)[] | null | undefined, locale: Locale): ArchiveQuote[] {
  const byId = new Map(quotes.map((quote) => [quote.id, quote]))
  return (selected ?? []).flatMap((value) => {
    const quote = byId.get(typeof value === 'number' ? value : value.id)
    const text = quote?.text?.trim()
    if (!quote || !text) return []
    const [article] = publishedSlugs([quote.sourceArticle ?? 0])
    return [{
      key: String(quote.id), text, author: quote.author ?? undefined,
      href: article ? `/${locale}/${entryRoutes.article}/${article}` : quote.sourceUrl ?? undefined,
    }]
  })
}

async function payloadArchive(locale: Locale, editor?: User): Promise<Archive> {
  const cms = await getPayloadClient()
  const options = { locale, depth: 1, draft: false, fallbackLocale: 'en' as const, overrideAccess: false }
  const list = { ...options, pagination: false, where: { _status: { equals: 'published' } } }
  const [works, exhibitions, articles, publications, biography, taxonomy, quotes, home, about] = await Promise.all([
    cms.find({ collection: 'artworks', ...list }),
    cms.find({ collection: 'exhibitions', ...list }),
    cms.find({ collection: 'articles', ...list }),
    cms.find({ collection: 'publications', ...list }),
    cms.find({ collection: 'biographyEvents', ...list }),
    cms.find({ collection: 'taxonomyTerms', ...options, depth: 0, pagination: false, sort: 'name' }),
    cms.find({ collection: 'quotes', ...list, fallbackLocale: false }),
    cms.findGlobal({ slug: 'homePage', ...options, ...(editor && { draft: true, user: editor }) }),
    cms.findGlobal({ slug: 'aboutPage', ...options }),
  ])
  const publishedWorks = works.docs.filter((doc) => doc._status === 'published')
  const publishedExhibitions = exhibitions.docs.filter((doc) => doc._status === 'published')
  const publishedPublications = publications.docs.filter((doc) => doc._status === 'published')

  const worksById = new Map(publishedWorks.map((doc) => [doc.id, doc]))
  const exhibitionsById = new Map(publishedExhibitions.map((doc) => [doc.id, doc]))
  const publicationsById = new Map(publishedPublications.map((doc) => [doc.id, doc]))

  const exhibitionsForWork = new Map<number, Set<number>>()
  for (const item of publishedExhibitions) {
    for (const workId of relationIds(item.artworks)) {
      if (worksById.has(workId)) addReverseLink(exhibitionsForWork, workId, item.id)
    }
  }
  const publicationsForWork = new Map<number, Set<number>>()
  for (const item of publishedPublications) {
    for (const workId of relationIds(item.relatedArtworks)) {
      if (worksById.has(workId)) addReverseLink(publicationsForWork, workId, item.id)
    }
  }
  const worksForExhibition = new Map<number, Set<number>>()
  const worksForPublication = new Map<number, Set<number>>()
  for (const work of publishedWorks) {
    for (const exhibitionId of relationIds(work.relatedExhibitions)) {
      if (exhibitionsById.has(exhibitionId)) addReverseLink(worksForExhibition, exhibitionId, work.id)
    }
    for (const publicationId of relationIds(work.relatedPublications)) {
      if (publicationsById.has(publicationId)) addReverseLink(worksForPublication, publicationId, work.id)
    }
  }

  const entries: ArchiveEntry[] = [
    ...publishedWorks.map((work): ArchiveEntry => {
      const dimensions = formatDimensions(work)
      const relatedExhibitionIds = new Set([...relationIds(work.relatedExhibitions), ...(exhibitionsForWork.get(work.id) ?? [])])
      const relatedExhibitions = [...relatedExhibitionIds]
        .flatMap((id) => {
          const item = exhibitionsById.get(id)
          return item ? [toRelatedExhibition(item)] : []
        })
        .sort((left, right) => compareRelatedByYearDesc(left, right, locale))
      const relatedPublicationIds = new Set([...relationIds(work.relatedPublications), ...(publicationsForWork.get(work.id) ?? [])])
      const relatedPublications = [...relatedPublicationIds]
        .flatMap((id) => {
          const item = publicationsById.get(id)
          return item ? [toRelatedPublication(item)] : []
        })
        .sort((left, right) => compareRelatedByYearDesc(left, right, locale))
      return {
        type: 'artwork', slug: work.slug, title: work.title, date: work.dateValue ?? '',
        // A08: summary merged into body; derive plain-text excerpt from body (legacy summary only as fallback while body is blank).
        summary: excerptFromRichText(work.body) ?? work.summary ?? undefined,
        body: isBlank(work.body) ? null : work.body,
        images: images(...(work.images ?? [])),
        genre: termSlugs(work.genre), medium: termSlugs(work.medium), support: termSlugs(work.support),
        size: work.sizeBucket ?? 'unknown', area: (work.width ?? 0) * (work.height ?? 0),
        details: compact([...termNames(work.medium), ...termNames(work.support)]), dimensions,
        relatedExhibitions,
        relatedPublications,
      }
    }),
    ...publishedExhibitions.map((item): ArchiveEntry => ({
      type: 'exhibition', slug: item.slug, title: item.title, date: item.startDate?.slice(0, 10) ?? '',
      summary: item.searchText ?? item.summary ?? undefined, body: item.body, images: images(item.poster, ...(item.gallery ?? [])),
      details: compact([item.venue, item.city, item.country, item.curators, item.endDate?.slice(0, 10)]),
      metadata: [
        { label: locale === 'zh' ? '策展人' : 'Curators', value: item.curators ?? '' },
        { label: locale === 'zh' ? '日期' : 'Dates', value: formatExhibitionDates(item.startDate, item.endDate, locale) },
        { label: locale === 'zh' ? '场馆' : 'Venue', value: compact([item.venue, item.city, item.country]).join(', ') },
        { label: locale === 'zh' ? '主办方' : 'Organizer', value: item.organizer ?? '' },
        { label: locale === 'zh' ? '协办方' : 'Co-organizer', value: item.coOrganizer ?? '' },
      ].filter(({ value }) => value),
      location: compact([item.venue, compact([item.city, item.country]).join(locale === 'zh' ? '，' : ', ')]),
      related: unionWorkSlugs(item.artworks, worksForExhibition.get(item.id), worksById),
    })),
    ...articles.docs.map((item): ArchiveEntry => {
      const date = formatPublishedAt(item.publishedAt, item.publishedAtPrecision) ?? ''
      const byline = articleByline(item.author, date, locale)
      return {
        type: 'article', slug: item.slug, title: item.title, date,
        // 摘要已并入正文（A16）：摘要从正文提取，旧摘要列只在正文空白时兜底（迁移前的历史数据）。
        summary: excerptFromRichText(item.body) ?? item.summary ?? undefined, body: isBlank(item.body) ? null : item.body, images: images(item.image),
        category: item.type, author: item.author ?? undefined, details: compact([item.source]),
        metadata: [
          ...(byline ? [byline] : []),
          { label: locale === 'zh' ? '来源' : 'Source', value: item.source ?? '' },
        ].filter(({ value }) => value),
        related: publishedSlugs(item.relatedArtworks),
      }
    }),
    ...publishedPublications.map((item): ArchiveEntry => {
      const date = formatPublishedAt(item.publishedAt, item.publishedAtPrecision) ?? ''
      const sections = {
        unfold: locale === 'zh' ? '展开状态' : 'Unfold',
        contents: locale === 'zh' ? '目录' : 'Contents',
        inside: locale === 'zh' ? '内页' : 'Inside pages',
        info: locale === 'zh' ? '出版信息' : 'Publication Information',
        back: locale === 'zh' ? '封底' : 'Back Cover',
      }
      // A19：六个固定小标题区块按序渲染；空区块在源头即无图可进，前台自然隐藏。不再读 gallerySection。
      const sectioned = (label: string, value: (number | Media)[] | null | undefined) =>
        images(...(value ?? [])).map((image) => ({ ...image, section: label }))
      return {
        type: 'publication', slug: item.slug, title: item.title, date,
        // A18：摘要已并入正文；摘要从正文提取，旧摘要列只在正文空白时兜底（迁移前的历史数据）。
        summary: excerptFromRichText(item.body) ?? item.summary ?? undefined,
        body: isBlank(item.body) ? null : item.body,
        images: [
          ...images(item.cover),
          ...sectioned(sections.unfold, item.unfoldImages),
          ...sectioned(sections.contents, item.contentsImages),
          ...sectioned(sections.inside, item.insidePagesImages),
          ...sectioned(sections.info, item.publicationInfoImages),
          ...sectioned(sections.back, item.backCover ? [item.backCover] : []),
        ],
        author: item.authors ?? undefined, contents: item.contentsText ?? undefined,
        details: compact([item.publisher, item.isbn && `ISBN ${item.isbn}`, item.bibliography]),
        metadata: [
          { label: locale === 'zh' ? '作者' : 'Authors', value: item.authors ?? '' },
          { label: locale === 'zh' ? '出版社' : 'Publisher', value: item.publisher ?? '' },
          { label: locale === 'zh' ? '出版地点' : 'Place', value: item.publicationPlace ?? '' },
          { label: 'ISBN', value: item.isbn ?? '' },
          { label: locale === 'zh' ? '出版日期' : 'Published', value: date },
          { label: locale === 'zh' ? '书目信息' : 'Bibliography', value: item.bibliography ?? '' },
        ].filter(({ value }) => value),
        related: unionWorkSlugs(item.relatedArtworks, worksForPublication.get(item.id), worksById),
      }
    }),
    ...biography.docs.map((item): ArchiveEntry => ({
      type: 'biography', slug: item.slug, title: item.title ?? '', date: item.dateValue ?? '',
      // A22 (HIY-65)：摘要已并入正文；摘要从正文提取，旧摘要列只在正文空白时兜底（迁移前的历史数据）。
      summary: excerptFromRichText(item.body) ?? item.summary ?? undefined,
      body: isBlank(item.body) ? null : item.body,
      images: [],
    })),
  ]
  const terms = (kind: TaxonomyTerm['kind']) =>
    taxonomy.docs.filter((term) => term.kind === kind).map(({ name, slug }) => ({ name, slug }))
  return {
    entries,
    terms: { genre: terms('genre'), medium: terms('medium'), support: terms('support') },
    briefYear: home.briefYear ?? undefined,
    intro: home.introduction ?? undefined,
    featured: selectedSlugs(works.docs, home.featuredArtwork ? [home.featuredArtwork] : [])[0],
    homeWorks: hasSelection(...Object.values(homeWorkFields).map((field) => home[field])) ? {
      figure: selectedSlugs(works.docs, home[homeWorkFields.figure]),
      abstract: selectedSlugs(works.docs, home[homeWorkFields.abstract]),
      landscape: selectedSlugs(works.docs, home[homeWorkFields.landscape]),
      other: selectedSlugs(works.docs, home[homeWorkFields.other]),
    } : undefined,
    featuredPortrait: images(home.featuredPortrait)[0],
    featuredExhibitions: hasSelection(home.featuredExhibitions)
      ? selectedSlugs(exhibitions.docs, home.featuredExhibitions) : undefined,
    featuredQuotes: selectedQuotes(quotes.docs, home.quotes, locale),
    aboutTitle: about.title ?? undefined, biography: about.biography, portrait: images(about.portrait)[0],
    aboutPhotos: images(...(about.photos ?? [])), collectionPhotos: images(...(about.collectionPhotos ?? [])),
    aboutQuotes: selectedQuotes(quotes.docs, about.quotes, locale), studioLogo: images(home.studioLogo)[0],
    quoteBody: about.quoteBody,
    collections: about.collections ?? undefined, studioEmail: home.studioEmail?.trim() || undefined,
    studioWechatId: home.studioWechatId?.trim() || undefined, studioWechatQr: images(home.studioWechatQr)[0],
  }
}

export const getArchive = cache(async (locale: Locale): Promise<Archive> => {
  if (process.env.CONTENT_SOURCE === 'fixture') {
    if (process.env.APP_ENV !== 'test') throw new Error('Prototype fixtures require APP_ENV=test')
    return prototypeArchive(locale)
  }
  return payloadArchive(locale)
})

// The home page as it would look if the saved draft were published now.
export function getHomeDraft(locale: Locale, editor: User): Promise<Archive> {
  return payloadArchive(locale, editor)
}

// The languages in which visitors can open an entry.
export async function entryLanguages({ slug, type }: Pick<ArchiveEntry, 'slug' | 'type'>): Promise<Locale[]> {
  if (process.env.CONTENT_SOURCE === 'fixture') return [...locales]
  const cms = await getPayloadClient()
  const found = await Promise.all(locales.map((locale) => cms.count({
    collection: entryCollections[type], locale, overrideAccess: false, where: { slug: { equals: slug }, _status: { equals: 'published' } },
  })))
  return locales.filter((_, index) => found[index].totalDocs > 0)
}

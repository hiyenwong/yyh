import type { Where } from 'payload'
import type { Locale } from '../../i18n/locale'
import type { Artwork } from '../../payload-types'
import { getPayloadClient } from '../payload/server'
import { images } from './archive'
import { formatPublicationDate, formatPublishedAt } from './dates'
import { formatDimensions } from './dimensions'
import { excerptFromRichText } from './body-merge'
import { prototypeArchive } from './prototype'
import { searchCategories, searchEntries, validSearchText, type SearchCategory } from './queries'
import type { ArchiveEntry } from './types'

const pageSize = 20
const searchFields = { slug: true, title: true, summary: true } as const

function criteria(query: string, fields: string[]): Where {
  return {
    _status: { equals: 'published' },
    or: fields.map((field) => ({ [field]: { contains: query } })),
  }
}

function termNames(values: Artwork['genre']): string[] {
  return (values ?? []).flatMap((value) => (typeof value === 'number' || !value?.name ? [] : [value.name]))
}

function richTextExcerpt(body: unknown, summary: string | null | undefined): string | undefined {
  // A16 / A18 (articles and publications): summary merged into body; derive plain-text excerpt from body and fall back to legacy summary only when body is blank.
  const fromBody = excerptFromRichText(body)
  if (fromBody) return fromBody
  const legacy = summary?.trim()
  return legacy || undefined
}

async function searchPublished(locale: Locale, query: string, categories: readonly SearchCategory[]): Promise<ArchiveEntry[]> {
  const cms = await getPayloadClient()
  const options = { locale, fallbackLocale: false, depth: 1, draft: false, overrideAccess: false, pagination: false, sort: 'slug' } as const
  const active = new Set<SearchCategory>(categories.length ? categories : searchCategories)
  const wantLiterature = active.has('literature')
  const wantNews = active.has('news')
  const wantArticles = wantLiterature || wantNews

  const articleCriteria = criteria(query, ['title', 'searchText', 'author'])
  const articleWhere: Where = wantLiterature && wantNews
    ? articleCriteria
    : {
        and: [
          articleCriteria,
          { type: { equals: wantNews ? 'news' : 'literature' } },
        ],
      }

  const [works, exhibitions, articles, publications] = await Promise.all([
    active.has('work')
      ? cms.find({
          // A08: artwork summary merged into body; query private localized searchText with overrideAccess: true,
          // strictly scoped to draft: false, single locale, fallbackLocale: false, and _status = published.
          ...options, overrideAccess: true, collection: 'artworks', where: criteria(query, ['title', 'searchText']),
          select: { slug: true, title: true, body: true, dateValue: true, images: true, medium: true, support: true, height: true, width: true, depth: true, unit: true },
        })
      : Promise.resolve({ docs: [] }),
    active.has('exhibition')
      ? cms.find({
          ...options, collection: 'exhibitions', where: criteria(query, ['title', 'searchText']),
          select: { ...searchFields, searchText: true, startDate: true, poster: true },
        })
      : Promise.resolve({ docs: [] }),
    wantArticles
      ? cms.find({
          // 文章的摘要已并入正文（A16）：按正文纯文字列匹配，卡片摘要从正文提取。
          // searchText 仅允许文章管理者经 API 读取；此处已限定 draft: false、单语言 locale 且 _status = published。
          ...options, overrideAccess: true, collection: 'articles', where: articleWhere,
          select: { ...searchFields, type: true, body: true, publishedAt: true, publishedAtPrecision: true, author: true, image: true },
        })
      : Promise.resolve({ docs: [] }),
    active.has('publication')
      ? cms.find({
          // A18: publication summary merged into body; query private localized searchText with overrideAccess: true,
          // strictly scoped to draft: false, single locale, fallbackLocale: false, and _status = published.
          ...options, overrideAccess: true, collection: 'publications', where: criteria(query, ['title', 'searchText', 'authors']),
          select: { ...searchFields, body: true, publishedAt: true, publishedAtPrecision: true, authors: true, publisher: true, publicationPlace: true, isbn: true, bibliography: true, cover: true },
        })
      : Promise.resolve({ docs: [] }),
  ])

  const mappedArticles: ArchiveEntry[] = articles.docs.map((doc): ArchiveEntry => ({
    type: 'article',
    slug: doc.slug,
    title: doc.title,
    summary: richTextExcerpt(doc.body, doc.summary),
    date: formatPublishedAt(doc.publishedAt, doc.publishedAtPrecision) ?? '',
    author: doc.author ?? undefined,
    category: doc.type ?? 'literature',
    images: images(doc.image),
  }))

  const literatureEntries = mappedArticles.filter((entry) => entry.category !== 'news')
  const newsEntries = mappedArticles.filter((entry) => entry.category === 'news')

  // MoDao 5-category ordering: work -> exhibition -> literature -> publication -> NEWS.
  const entries: ArchiveEntry[] = [
    ...works.docs.map((doc): ArchiveEntry => {
      const details = [...termNames(doc.medium), ...termNames(doc.support)]
      const dimensions = formatDimensions(doc)
      return {
        type: 'artwork',
        slug: doc.slug,
        title: doc.title,
        // A08: body only; the retired artwork summary is never shown.
        summary: excerptFromRichText(doc.body),
        date: doc.dateValue ?? '',
        images: images(doc.images?.[0]),
        details: details.length ? details : undefined,
        dimensions,
      }
    }),
    ...exhibitions.docs.map((doc): ArchiveEntry => ({
      type: 'exhibition',
      slug: doc.slug,
      title: doc.title,
      summary: doc.searchText ?? doc.summary ?? undefined,
      date: doc.startDate?.slice(0, 10) ?? '',
      images: images(doc.poster),
    })),
    ...literatureEntries,
    ...publications.docs.map((doc): ArchiveEntry => {
      const publisherLine = [doc.publisher?.trim(), doc.publicationPlace?.trim()].filter(Boolean).join(locale === 'zh' ? '，' : ', ')
      const isbnLine = doc.isbn?.trim() ? `ISBN: ${doc.isbn.trim()}` : ''
      const formattedDate = formatPublishedAt(doc.publishedAt, doc.publishedAtPrecision) ?? ''
      const dateLine = formatPublicationDate(formattedDate, locale)
      const details = [publisherLine, isbnLine, dateLine].filter(Boolean)
      return {
        type: 'publication',
        slug: doc.slug,
        title: doc.title,
        // A18：摘要已并入正文；卡片摘要从正文提取，旧摘要列只在正文空白时兜底。
        summary: richTextExcerpt(doc.body, doc.summary),
        date: formattedDate,
        author: doc.authors ?? undefined,
        details: details.length ? details : undefined,
        images: images(doc.cover),
      }
    }),
    ...newsEntries,
  ]
  // SQLite LIKE treats these as wildcards, while the public search treats them literally.
  return /[%_]/.test(query) ? searchEntries(entries, query, locale, categories) : entries
}

export async function searchArchive(
  locale: Locale,
  query: string,
  page: number,
  categories: readonly SearchCategory[] = [],
) {
  const text = query.trim()
  let entries: ArchiveEntry[] = []
  if (validSearchText(text)) {
    if (process.env.CONTENT_SOURCE === 'fixture') {
      if (process.env.APP_ENV !== 'test') throw new Error('Prototype fixtures require APP_ENV=test')
      entries = searchEntries(prototypeArchive(locale).entries, text, locale, categories)
    } else {
      entries = await searchPublished(locale, text, categories)
    }
  }
  const totalPages = Math.ceil(entries.length / pageSize)
  return {
    docs: page > 0 ? entries.slice((page - 1) * pageSize, page * pageSize) : [],
    totalDocs: entries.length, page, totalPages,
    hasNextPage: page >= 1 && page < totalPages,
    hasPrevPage: page > 1 && totalPages > 0,
  }
}

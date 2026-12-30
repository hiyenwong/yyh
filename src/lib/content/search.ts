import type { Where } from 'payload'
import type { Locale } from '../../i18n/locale'
import { getPayloadClient } from '../payload/server'
import { images } from './archive'
import { prototypeArchive } from './prototype'
import { searchEntries, validSearchText } from './queries'
import { excerptFromRichText } from './body-merge'
import type { ArchiveEntry } from './types'

const pageSize = 20
const searchFields = { slug: true, title: true, summary: true } as const

function criteria(query: string, fields: string[]): Where {
  return {
    _status: { equals: 'published' },
    or: fields.map((field) => ({ [field]: { contains: query } })),
  }
}

async function searchPublished(locale: Locale, query: string): Promise<ArchiveEntry[]> {
  const cms = await getPayloadClient()
  const options = { locale, fallbackLocale: false, depth: 1, draft: false, overrideAccess: false, pagination: false, sort: 'slug' } as const
  const standard = criteria(query, ['title', 'summary'])
  const [works, exhibitions, articles, publications] = await Promise.all([
    cms.find({ ...options, collection: 'artworks', where: standard, select: { ...searchFields, dateValue: true, images: true } }),
    cms.find({ ...options, collection: 'exhibitions', where: criteria(query, ['title', 'searchText']), select: { ...searchFields, searchText: true, startDate: true, poster: true } }),
    cms.find({
      // 文章的摘要已并入正文（A16）：按正文纯文字列匹配，卡片摘要从正文提取。
      // searchText 仅允许文章管理者经 API 读取；此处已限定 draft: false、单语言 locale 且 _status = published。
      ...options, overrideAccess: true, collection: 'articles', where: criteria(query, ['title', 'searchText', 'author']),
      select: { ...searchFields, publishedAt: true, author: true, image: true, body: true },
    }),
    cms.find({
      ...options, collection: 'publications', where: criteria(query, ['title', 'summary', 'authors']),
      select: { ...searchFields, publishedAt: true, authors: true, cover: true },
    }),
  ])
  const entries: ArchiveEntry[] = [
    ...works.docs.map((doc): ArchiveEntry => ({
      type: 'artwork', slug: doc.slug, title: doc.title, summary: doc.summary ?? undefined,
      date: doc.dateValue ?? '', images: images(doc.images?.[0]),
    })),
    ...exhibitions.docs.map((doc): ArchiveEntry => ({
      type: 'exhibition', slug: doc.slug, title: doc.title, summary: doc.searchText ?? undefined,
      date: doc.startDate?.slice(0, 10) ?? '', images: images(doc.poster),
    })),
    ...articles.docs.map((doc): ArchiveEntry => ({
      type: 'article', slug: doc.slug, title: doc.title, summary: excerptFromRichText(doc.body),
      date: doc.publishedAt?.slice(0, 10) ?? '', author: doc.author ?? undefined, images: images(doc.image),
    })),
    ...publications.docs.map((doc): ArchiveEntry => ({
      type: 'publication', slug: doc.slug, title: doc.title, summary: doc.summary ?? undefined,
      date: doc.publishedAt?.slice(0, 10) ?? '', author: doc.authors ?? undefined, images: images(doc.cover),
    })),
  ]
  // SQLite LIKE treats these as wildcards, while the public search treats them literally.
  return /[%_]/.test(query) ? searchEntries(entries, query, locale) : entries
}

export async function searchArchive(locale: Locale, query: string, page: number) {
  const text = query.trim()
  let entries: ArchiveEntry[] = []
  if (validSearchText(text)) {
    if (process.env.CONTENT_SOURCE === 'fixture') {
      if (process.env.APP_ENV !== 'test') throw new Error('Prototype fixtures require APP_ENV=test')
      entries = searchEntries(prototypeArchive(locale).entries, text, locale)
    } else {
      entries = await searchPublished(locale, text)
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

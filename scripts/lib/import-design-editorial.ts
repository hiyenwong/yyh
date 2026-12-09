import { commitTransaction, createLocalReq, initTransaction, killTransaction } from 'payload'
import type { Payload, PayloadRequest } from 'payload'
import content from '../content/modao-editorial.json'
import { plainTextBody } from './import-local-design'

const noFallback = { depth: 0, fallbackLocale: false } as const
const locales = ['en', 'zh'] as const

export async function importDesignEditorial(cms: Payload) {
  const req = await createLocalReq({}, cms)
  const started = await initTransaction(req)
  try {
    const result = await writeEditorial(cms, req)
    if (started) await commitTransaction(req)
    return result
  } catch (error) {
    await killTransaction(req)
    throw error
  }
}

async function writeEditorial(cms: Payload, req: PayloadRequest) {
  let events = 0
  for (const event of content.timeline) {
    const { totalDocs } = await cms.count({
      req, collection: 'biographyEvents', where: { slug: { equals: event.slug } },
    })
    if (totalDocs > 0) continue
    const { id } = await cms.create({
      req, collection: 'biographyEvents', locale: 'en', draft: true,
      data: { ...event.en, slug: event.slug, dateValue: event.year, datePrecision: 'year' },
    })
    await cms.update({ req, collection: 'biographyEvents', id, locale: 'zh', draft: true, data: event.zh })
    await cms.update({
      req, collection: 'biographyEvents', id, locale: 'en', data: { _status: 'published' },
    })
    events++
  }

  const { docs: [article] } = await cms.find({
    req, collection: 'articles', where: { slug: { equals: 'yu-youhan-and-his-mountains' } }, limit: 1, depth: 0,
  })
  let articleLocales = 0
  if (article?._status === 'published') {
    const latest = await cms.findByID({ req, collection: 'articles', id: article.id, draft: true, depth: 0 })
    if (latest._status === 'published') {
      for (const locale of locales) {
        const doc = await cms.findByID({ req, collection: 'articles', id: article.id, locale, ...noFallback })
        if (doc.body) continue
        await cms.update({
          req, collection: 'articles', id: article.id, locale, draft: true,
          data: { body: plainTextBody(content.article[locale]) },
        })
        articleLocales++
      }
      if (articleLocales) {
        await cms.update({ req, collection: 'articles', id: article.id, locale: 'en', data: { _status: 'published' } })
      }
    }
  }

  const { docs: [book] } = await cms.find({
    req, collection: 'publications', where: { slug: { equals: 'exhibition-catalogue' } }, limit: 1, depth: 0,
  })
  let publisherLocales = 0
  if (book?._status === 'published') {
    const latest = await cms.findByID({ req, collection: 'publications', id: book.id, draft: true, depth: 0 })
    if (latest._status === 'published') {
      const publishers = { en: "Shanghai People's Fine Arts Publishing House", zh: '上海人民美术出版社' }
      for (const locale of locales) {
        const doc = await cms.findByID({ req, collection: 'publications', id: book.id, locale, ...noFallback })
        if (doc.publisher) continue
        await cms.update({
          req, collection: 'publications', id: book.id, locale, draft: true,
          data: { publisher: publishers[locale] },
        })
        publisherLocales++
      }
      if (publisherLocales) {
        await cms.update({ req, collection: 'publications', id: book.id, locale: 'en', data: { _status: 'published' } })
      }
    }
  }
  const { docs: [exhibition] } = await cms.find({
    req, collection: 'exhibitions', where: { slug: { equals: 'early-experience-and-last-style' } }, limit: 1, depth: 0,
  })
  let locationLocales = 0
  if (exhibition?._status === 'published') {
    const latest = await cms.findByID({ req, collection: 'exhibitions', id: exhibition.id, draft: true, depth: 0 })
    if (latest._status === 'published') {
      const locations = { en: { city: 'Shenzhen', country: 'China' }, zh: { city: '深圳', country: '中国' } }
      for (const locale of locales) {
        const doc = await cms.findByID({ req, collection: 'exhibitions', id: exhibition.id, locale, ...noFallback })
        if (doc.city && doc.country) continue
        await cms.update({ req, collection: 'exhibitions', id: exhibition.id, locale, draft: true, data: {
          city: doc.city || locations[locale].city, country: doc.country || locations[locale].country,
        } })
        locationLocales++
      }
      if (locationLocales) {
        await cms.update({ req, collection: 'exhibitions', id: exhibition.id, locale: 'en', data: { _status: 'published' } })
      }
    }
  }
  return { events, articleLocales, publisherLocales, locationLocales }
}

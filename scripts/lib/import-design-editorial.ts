import { commitTransaction, createLocalReq, initTransaction, killTransaction } from 'payload'
import type { Payload, PayloadRequest } from 'payload'
import { publishedLanguages } from '../../src/lib/content/languages'
import { plainTextOfRichText } from '../../src/lib/content/body-merge'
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

// Publishing a record that is hidden in one language, or that has a newer draft, would expose text
// an editor is still holding back.
async function isPublicInBoth(cms: Payload, req: PayloadRequest, collection: 'articles' | 'publications' | 'exhibitions', id: number): Promise<boolean> {
  const options = { req, collection, id, locale: 'all', depth: 0 } as const
  const [live, latest] = [await cms.findByID({ ...options, draft: false }), await cms.findByID({ ...options, draft: true })]
  return [live, latest].every(({ _status }) => publishedLanguages(_status).length === locales.length)
}

async function writeEditorial(cms: Payload, req: PayloadRequest) {
  let events = 0
  for (const event of content.timeline) {
    const { totalDocs } = await cms.count({
      req, collection: 'biographyEvents', where: { slug: { equals: event.slug } },
    })
    if (totalDocs > 0) continue
    // A22（HIY-65）后以正文成文：示例事件只有摘要时按迁移同规则以摘要成段。
    const en = event.en as { title?: string; summary?: string }
    const zh = event.zh as { title?: string; summary?: string }
    const { id } = await cms.create({
      req, collection: 'biographyEvents', locale: 'en', draft: true,
      data: {
        title: en.title, summary: en.summary, slug: event.slug, baseLocale: 'zh', dateValue: event.year, datePrecision: 'year',
        body: plainTextBody([en.summary ?? '']),
      },
    })
    await cms.update({ req, collection: 'biographyEvents', id, locale: 'zh', draft: true, data: {
      title: zh.title, summary: zh.summary, body: plainTextBody([zh.summary ?? '']),
    } })
    await cms.update({
      req, collection: 'biographyEvents', id, publishAllLocales: true, data: { _status: 'published' },
    })
    events++
  }

  const { docs: [article] } = await cms.find({
    req, collection: 'articles', where: { slug: { equals: 'yu-youhan-and-his-mountains' } }, limit: 1, depth: 0,
  })
  let articleLocales = 0
  if (article && await isPublicInBoth(cms, req, 'articles', article.id)) {
    for (const locale of locales) {
      const doc = await cms.findByID({ req, collection: 'articles', id: article.id, locale, ...noFallback })
      // A16 后示例文章已有正文（导入时以摘要成文）：按纯文字判断是否已是这版编辑内容，保持重导入幂等。
      const target = plainTextBody(content.article[locale])
      if (doc.body && plainTextOfRichText(doc.body) === plainTextOfRichText(target)) continue
      await cms.update({
        req, collection: 'articles', id: article.id, locale, draft: true,
        data: { body: target },
      })
      articleLocales++
    }
    if (articleLocales) {
      await cms.update({ req, collection: 'articles', id: article.id, publishAllLocales: true, data: { _status: 'published' } })
    }
  }

  const { docs: [book] } = await cms.find({
    req, collection: 'publications', where: { slug: { equals: 'exhibition-catalogue' } }, limit: 1, depth: 0,
  })
  let publisherLocales = 0
  if (book && await isPublicInBoth(cms, req, 'publications', book.id)) {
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
      await cms.update({ req, collection: 'publications', id: book.id, publishAllLocales: true, data: { _status: 'published' } })
    }
  }
  const { docs: [exhibition] } = await cms.find({
    req, collection: 'exhibitions', where: { slug: { equals: 'early-experience-and-last-style' } }, limit: 1, depth: 0,
  })
  let locationLocales = 0
  if (exhibition && await isPublicInBoth(cms, req, 'exhibitions', exhibition.id)) {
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
      await cms.update({ req, collection: 'exhibitions', id: exhibition.id, publishAllLocales: true, data: { _status: 'published' } })
    }
  }
  return { events, articleLocales, publisherLocales, locationLocales }
}

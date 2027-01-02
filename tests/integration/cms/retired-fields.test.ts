import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { Artworks } from '../../../src/collections/Artworks'
import { BiographyEvents } from '../../../src/collections/BiographyEvents'
import { sharedFields } from '../../../src/lib/content/languages'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

// Fields the admin no longer shows but whose stored values stay. They must remain shared fields, whose draft value
// the language-by-language publishing keeps away from visitors. 标题与摘要走同一路径，但它们是文字列：
// 退休用 NoField 组件（retiredAdmin，零 admin.hidden），留开发布/撤下处理范围，草稿值到不了访客。
it('still handles the fields that the forms no longer show as fields shared by both languages', () => {
  expect(sharedFields(Artworks.fields).map(({ path }) => path)).toContain('displayOrder')
  // HIY-65 (A24)：生平事件的图片与排序字段退役保留（DC-012）；类型也是随发布处理的共用字段。
  expect(sharedFields(BiographyEvents.fields).map(({ path }) => path)).toEqual(expect.arrayContaining(['image', 'sortOrder', 'type']))
  const retired = BiographyEvents.fields.filter((field) => 'name' in field && ['title', 'summary'].includes(field.name))
  expect(retired).toHaveLength(2)
  for (const field of retired) {
    expect(String(field.admin?.components?.Field)).toContain('/NoField#NoField')
    expect('hidden' in field.admin! && field.admin.hidden).not.toBe(true)
  }
})

it('keeps drafts of those fields private when one language is taken down', async () => {
  const data = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#765' } }).png().toBuffer()
  const image = async (name: string) => (await cms.create({ collection: 'media', locale: 'en', data: { alt: name }, file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length } })).id
  const [first, second] = [await image('first'), await image('second')]

  const event = (await cms.create({ collection: 'biographyEvents', draft: true, locale: 'zh', data: {
    title: '中文', dateValue: '1990', datePrecision: 'year', type: 'biography', body: plainTextBody(['中文正文。']), image: first, sortOrder: 1,
  } })).id
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'en', draft: true, data: { title: 'English', body: plainTextBody(['English body.']) } })
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'en', data: { _status: 'published' } })
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'zh', draft: true, data: { type: 'brief', image: second, sortOrder: 9 } })
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'zh', data: { _status: 'draft' } })
  expect(await cms.findByID({ collection: 'biographyEvents', id: event, locale: 'en', draft: false, depth: 0 })).toMatchObject({ type: 'biography', image: first, sortOrder: 1 })

  const work = (await cms.create({ collection: 'artworks', draft: true, locale: 'zh', data: { title: '作品', displayOrder: 1, images: [first] } })).id
  await cms.update({ collection: 'artworks', id: work, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'artworks', id: work, locale: 'en', data: { title: 'Work', _status: 'published' } })
  await cms.update({ collection: 'artworks', id: work, locale: 'zh', draft: true, data: { displayOrder: 9 } })
  await cms.update({ collection: 'artworks', id: work, locale: 'zh', data: { _status: 'draft' } })
  expect(await cms.findByID({ collection: 'artworks', id: work, locale: 'en', draft: false, depth: 0 })).toMatchObject({ displayOrder: 1 })
})

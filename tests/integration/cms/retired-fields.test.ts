import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { Artworks } from '../../../src/collections/Artworks'
import { BiographyEvents } from '../../../src/collections/Editorial'
import { sharedFields } from '../../../src/lib/content/languages'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

// Fields the admin no longer shows but whose stored values stay. They must remain shared fields, whose draft value
// the language-by-language publishing keeps away from visitors.
it('still handles the fields that the forms no longer show as fields shared by both languages', () => {
  expect(sharedFields(Artworks.fields).map(({ path }) => path)).toContain('displayOrder')
  expect(sharedFields(BiographyEvents.fields).map(({ path }) => path)).toEqual(expect.arrayContaining(['image', 'sortOrder']))
})

it('keeps drafts of those fields private when one language is taken down', async () => {
  const data = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#765' } }).png().toBuffer()
  const image = async (name: string) => (await cms.create({ collection: 'media', locale: 'en', data: { alt: name }, file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length } })).id
  const [first, second] = [await image('first'), await image('second')]

  const event = (await cms.create({ collection: 'biographyEvents', draft: true, locale: 'zh', data: { title: '中文', dateValue: '1990', datePrecision: 'year', image: first, sortOrder: 1 } })).id
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'en', data: { title: 'English', _status: 'published' } })
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'zh', draft: true, data: { image: second, sortOrder: 9 } })
  await cms.update({ collection: 'biographyEvents', id: event, locale: 'zh', data: { _status: 'draft' } })
  expect(await cms.findByID({ collection: 'biographyEvents', id: event, locale: 'en', draft: false, depth: 0 })).toMatchObject({ image: first, sortOrder: 1 })

  const work = (await cms.create({ collection: 'artworks', draft: true, locale: 'zh', data: { title: '作品', displayOrder: 1, images: [first] } })).id
  await cms.update({ collection: 'artworks', id: work, locale: 'zh', data: { _status: 'published' } })
  await cms.update({ collection: 'artworks', id: work, locale: 'en', data: { title: 'Work', _status: 'published' } })
  await cms.update({ collection: 'artworks', id: work, locale: 'zh', draft: true, data: { displayOrder: 9 } })
  await cms.update({ collection: 'artworks', id: work, locale: 'zh', data: { _status: 'draft' } })
  expect(await cms.findByID({ collection: 'artworks', id: work, locale: 'en', draft: false, depth: 0 })).toMatchObject({ displayOrder: 1 })
})

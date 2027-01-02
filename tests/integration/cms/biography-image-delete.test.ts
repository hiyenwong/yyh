import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { languageEndpoints } from '../../../src/fields/languages'
import { assertUnreferenced, mediaReferences } from '../../../src/lib/content/references'

// The image of a biography event is no longer edited, but a stored one still counts as a use of the image while the
// event is public. In the draft of an event that is not public it only counts until the editor has removed it.
let cms: Payload
let counter = 0

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

async function image() {
  const data = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#765' } }).png().toBuffer()
  const name = `bio-${++counter}`
  return (await cms.create({ collection: 'media', locale: 'en', data: { alt: name }, file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length } })).id
}
const event = async (picture: number) => (await cms.create({
  collection: 'biographyEvents', draft: true, locale: 'en',
  data: { dateValue: '1990', datePrecision: 'year', body: plainTextBody([`Bio event ${++counter}`]), image: picture } as never,
})).id
const publish = async (id: number, languages: 'both' | 'zh') => {
  await cms.update({ collection: 'biographyEvents', id, locale: 'zh', draft: true, data: { body: plainTextBody([`事件 ${id}`]) } as never })
  if (languages === 'both') await cms.update({ collection: 'biographyEvents', id, locale: 'en', data: { _status: 'published' } as never, publishAllLocales: true } as never)
  else await cms.update({ collection: 'biographyEvents', id, locale: 'zh', data: { _status: 'published' } as never } as never)
}
const withdraw = (id: number) => cms.update({ collection: 'biographyEvents', id, locale: 'en', data: { _status: 'draft' } as never, unpublishAllLocales: true } as never)
const removeFromDraft = (id: number) => cms.update({ collection: 'biographyEvents', id, locale: 'en', draft: true, data: { image: null } as never })
const attempt = (id: number) => cms.delete({ collection: 'media', id }).then(() => 'deleted', (error: Error) => error.message)

describe('deleting the image of a biography event', () => {
  it('is refused while the draft of an event that was never published still links it, and allowed once it is removed and saved', async () => {
    const picture = await image()
    const id = await event(picture)
    expect(await attempt(picture)).toMatch(/biographyEvents/)
    await removeFromDraft(id)
    expect(await attempt(picture)).toBe('deleted')
    expect((await cms.findByID({ collection: 'biographyEvents', id, draft: true })).image).toBeNull()
  })

  it('stays refused after the removal is saved while the event is public, and is allowed once it is published', async () => {
    const picture = await image()
    const id = await event(picture)
    await publish(id, 'both')
    await removeFromDraft(id)
    expect(await attempt(picture)).toMatch(/biographyEvents/)
    await cms.update({ collection: 'biographyEvents', id, locale: 'en', data: { _status: 'published' } as never, publishAllLocales: true } as never)
    expect(await attempt(picture)).toBe('deleted')
  })

  it('is allowed after the event has been withdrawn and the removal saved', async () => {
    const picture = await image()
    const id = await event(picture)
    await publish(id, 'both')
    await withdraw(id)
    expect(await attempt(picture)).toMatch(/biographyEvents/)
    await removeFromDraft(id)
    expect(await attempt(picture)).toBe('deleted')
  })

  it('is refused while the event is public in one language only', async () => {
    const picture = await image()
    const id = await event(picture)
    await publish(id, 'zh')
    await removeFromDraft(id)
    expect(await attempt(picture)).toMatch(/biographyEvents/)
  })

  it('is refused when a public event uses the image among more than ten events that are not public', async () => {
    const picture = await image()
    // Their drafts no longer link the image; only the stored copy of each does, and none of them is public.
    for (let index = 0; index < 12; index++) await removeFromDraft(await event(picture))
    const publicId = await event(picture)
    await publish(publicId, 'both')
    // The public event is the newest, after the twelve unpublished ones.
    expect(await attempt(picture)).toMatch(new RegExp(`biographyEvents/${publicId}\\b`))
    // And the other way round: the public one first, then more than ten after it.
    const second = await image()
    const firstPublic = await event(second)
    await publish(firstPublic, 'both')
    for (let index = 0; index < 12; index++) await removeFromDraft(await event(second))
    expect(await attempt(second)).toMatch(new RegExp(`biographyEvents/${firstPublic}\\b`))
  })

  it('is refused when the references cannot be read', async () => {
    const find = vi.fn().mockRejectedValue(new Error('database unavailable'))
    const logger = { error: vi.fn() }
    const req = { payload: { find, findGlobal: find, findByID: find, logger }, i18n: { language: 'en' } } as never
    await expect(assertUnreferenced(req, 1, mediaReferences)).rejects.toThrow()
  })
})

describe('the language status the form reads', () => {
  it('records why it could not be read', async () => {
    const error = vi.fn()
    const handler = languageEndpoints('biographyEvents', [])[0].handler
    const req = { user: { id: 1, role: 'admin' }, routeParams: { id: '1' }, payload: { logger: { error }, collections: {} }, t: (key: string) => key } as never
    await expect(handler(req)).rejects.toThrow()
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ msg: expect.stringContaining('biographyEvents/1') }))
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CollectionSlug, Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'

// HIY-67 (A07): the address rules of DC-003 and DC-013 as the server enforces them.

let cms: Payload
let image: number

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const data = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#567' } }).png().toBuffer()
  image = (await cms.create({ collection: 'media', locale: 'en', data: { alt: 'addresses' }, file: { data, mimetype: 'image/png', name: 'addresses.png', size: data.length } })).id
})
afterAll(async () => { await cms?.destroy() })

type Doc = Record<string, unknown> & { id: number; slug: string }

async function create(collection: CollectionSlug, data: Record<string, unknown>, locale: 'zh' | 'en' = 'en'): Promise<Doc> {
  return await cms.create({ collection, locale, draft: true, depth: 0, data: data as never }) as unknown as Doc
}
async function save(collection: CollectionSlug, id: number, data: Record<string, unknown>, options: Record<string, unknown> = {}): Promise<Doc> {
  return await cms.update({ collection, id, locale: 'en', draft: true, depth: 0, data: data as never, ...options }) as unknown as Doc
}
const publish = (collection: CollectionSlug, id: number, locale: 'zh' | 'en', data: Record<string, unknown> = {}) =>
  cms.update({ collection, id, locale, depth: 0, data: { ...data, _status: 'published' } as never })
const draftSlug = async (collection: CollectionSlug, id: number) =>
  ((await cms.findByID({ collection, id, draft: true, depth: 0 })) as unknown as Doc).slug
const regenerate = (collection: CollectionSlug, id: number) =>
  save(collection, id, {}, { req: { query: { regenerateSlug: 'true' } } })
const slugError = { data: { errors: [{ path: 'slug' }] } }
const artwork = (title: string, data: Record<string, unknown> = {}) => create('artworks', { title, images: [image], ...data })

describe('generation', () => {
  it('uses the English title with transliteration and numbers a collision', async () => {
    const first = await create('artworks', { title: '白', _other_title: 'Weiß Øre' }, 'zh')
    const second = await artwork('Weiß Øre')
    expect([first.slug, second.slug]).toEqual(['weiss-ore', 'weiss-ore-2'])
  })

  it('counts an address held only by a draft as taken', async () => {
    const holder = await artwork('Draft Holder')
    await save('artworks', holder.id, { slug: 'only-in-a-draft' })
    expect((await artwork('Only In A Draft')).slug).toBe('only-in-a-draft-2')
    await expect(artwork('Other', { slug: 'only-in-a-draft' })).rejects.toMatchObject(slugError)
    // The public record still holds the first address.
    expect((await artwork('Draft Holder')).slug).toBe('draft-holder-2')
  })

  it.each([
    ['artworks', { dateValue: '1981', datePrecision: 'year' }, '1981'],
    ['biographyEvents', { dateValue: '1982-05', datePrecision: 'month' }, '1982'],
    ['exhibitions', { startDate: '1983-04-01T12:00:00.000Z' }, '1983'],
    ['articles', { publishedAt: '1984-04-01T12:00:00.000Z' }, '1984'],
    ['publications', { publishedAt: '1985-04-01T12:00:00.000Z' }, '1985'],
  ] as const)('numbers a %s without a Latin title by the year of its date', async (collection, date, year) => {
    const first = await create(collection, { title: '只有中文', ...date }, 'zh')
    const second = await create(collection, { title: '只有中文', ...date }, 'zh')
    expect([first.slug, second.slug]).toEqual([`${year}-1`, `${year}-2`])
  })

  it('gives a short random address without a date, and a dated one on request', async () => {
    const work = await create('artworks', { title: '无题' }, 'zh')
    expect(work.slug).toMatch(/^[0-9a-f]{8}$/)
    await save('artworks', work.id, { dateValue: '1971', datePrecision: 'year' })
    expect(await draftSlug('artworks', work.id)).toBe(work.slug)
    expect((await regenerate('artworks', work.id)).slug).toBe('1971-1')
  })

  it('keeps "content" for the page itself on biography events only', async () => {
    const event = await create('biographyEvents', { title: 'Content' })
    expect(event.slug).toBe('content-2')
    await expect(save('biographyEvents', event.id, { slug: 'content' })).rejects.toMatchObject(slugError)
    await expect(create('biographyEvents', { title: 'Typed', slug: 'content' })).rejects.toMatchObject(slugError)
    expect((await artwork('Content')).slug).toBe('content')
  })
})

describe('a typed address', () => {
  it('is taken as it is or refused', async () => {
    await artwork('Taken Address')
    const work = await artwork('Typed Address')
    for (const slug of ['Taken Address', 'taken-address', 'a--b', 7]) {
      await expect(save('artworks', work.id, { slug }), String(slug)).rejects.toMatchObject(slugError)
    }
    expect((await save('artworks', work.id, { slug: '  my-own  ' })).slug).toBe('my-own')
    expect((await save('artworks', work.id, { slug: 'my-own', title: 'Renamed' })).slug).toBe('my-own')
    expect((await save('artworks', work.id, { slug: '' })).slug).toBe('my-own')
    expect((await save('artworks', work.id, { title: 'Renamed Again' })).slug).toBe('my-own')
  })
})

describe('publication', () => {
  it('fixes the address once either language has been public', async () => {
    const work = await artwork('Locked Work')
    await publish('artworks', work.id, 'en')
    await expect(save('artworks', work.id, { slug: 'moved-away' })).rejects.toMatchObject(slugError)
    await expect(regenerate('artworks', work.id)).rejects.toMatchObject(slugError)
    await cms.update({ collection: 'artworks', id: work.id, locale: 'en', data: { _status: 'draft' } })
    await expect(save('artworks', work.id, { slug: 'moved-away' })).rejects.toMatchObject(slugError)
    await expect(publish('artworks', work.id, 'zh', { title: '锁定' })).resolves.toMatchObject({ slug: 'locked-work' })
  })

  it('checks the address again before the first publication', async () => {
    const first = await artwork('First Claim')
    const second = await artwork('Second Claim')
    await save('artworks', first.id, { slug: 'contested' })
    // Two saves at once can pass the check together; only the versions table holds drafts, without a constraint.
    const { docs: [version] } = await cms.db.findVersions({ collection: 'artworks', where: { and: [{ parent: { equals: second.id } }, { latest: { equals: true } }] } })
    await cms.db.updateVersion({ collection: 'artworks', id: version.id, versionData: { ...version, version: { ...version.version as Doc, slug: 'contested' } } as never })
    await expect(publish('artworks', second.id, 'en')).rejects.toMatchObject(slugError)
    await save('artworks', second.id, { slug: 'not-contested' })
    await expect(publish('artworks', first.id, 'en')).resolves.toMatchObject({ slug: 'contested' })
  })

  it('gives a copy its own address', async () => {
    const work = await artwork('Copied Work')
    const copy = await cms.duplicate({ collection: 'artworks', id: work.id, draft: true, depth: 0 }) as unknown as Doc
    expect(copy.slug).toMatch(/^copied-work-[0-9a-f]{8}$/)
  })

  it('answers a collision of two saves at once with an error on the address', async () => {
    const results = await Promise.allSettled([artwork('Same Moment'), artwork('Same Moment'), artwork('Same Moment')])
    const slugs = results.flatMap((result) => result.status === 'fulfilled' ? [result.value.slug] : [])
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject(slugError)
  })
})

describe('taxonomy terms', () => {
  const term = async (data: Record<string, unknown>, locale: 'zh' | 'en' = 'en') =>
    await cms.create({ collection: 'taxonomyTerms', locale, depth: 0, data: data as never }) as unknown as Doc
  const change = (id: number, data: Record<string, unknown>, options: Record<string, unknown> = {}) =>
    cms.update({ collection: 'taxonomyTerms', id, locale: 'en', depth: 0, data: data as never, ...options })

  it('takes the address from either name, numbered within its kind', async () => {
    const first = await term({ kind: 'medium', name: '墨', _other_name: 'Ink' }, 'zh')
    const second = await term({ kind: 'medium', name: 'Ink' })
    const support = await term({ kind: 'support', name: 'Ink' })
    expect([first.slug, second.slug, support.slug]).toEqual(['ink', 'ink-2', 'ink'])
    await expect(change(second.id, { slug: 'ink' })).rejects.toMatchObject(slugError)
    await expect(change(second.id, { slug: 'Ink Wash' })).rejects.toMatchObject(slugError)
    await expect(change(support.id, { kind: 'medium' })).rejects.toMatchObject(slugError)
  })

  it('numbers a Chinese name by the year of creation in Beijing', async () => {
    const year = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCFullYear()
    const made = await term({ kind: 'medium', name: '水墨' }, 'zh')
    expect(made.slug).toBe(`${year}-1`)
    // A creation time sent with a new term does not choose its year.
    expect((await term({ kind: 'medium', name: '岩彩', createdAt: '1999-01-01T00:00:00.000Z' }, 'zh')).slug).toBe(`${year}-2`)
  })

  it('keeps the address and kind of the genres the site names, and does not delete them', async () => {
    const figure = await term({ kind: 'genre', name: 'Figure' })
    expect(figure.slug).toBe('figure')
    await expect(change(figure.id, { slug: 'people' })).rejects.toMatchObject(slugError)
    await expect(change(figure.id, {}, { req: { query: { regenerateSlug: 'true' } } })).rejects.toMatchObject(slugError)
    await expect(change(figure.id, { kind: 'medium' })).rejects.toMatchObject({ data: { errors: [{ path: 'kind' }] } })
    await expect(cms.delete({ collection: 'taxonomyTerms', id: figure.id })).rejects.toMatchObject({ status: 409 })
    const bulk = await cms.delete({ collection: 'taxonomyTerms', where: { id: { equals: figure.id } } })
    expect(bulk.errors).toHaveLength(1)
    const bulkKind = await cms.update({ collection: 'taxonomyTerms', where: { id: { equals: figure.id } }, data: { kind: 'support' } })
    expect(bulkKind.errors).toHaveLength(1)
    await expect(change(figure.id, { name: 'Figures', kind: 'genre', slug: 'figure' })).resolves.toMatchObject({ slug: 'figure', kind: 'genre' })
  })

  it('leaves other terms free to change and to be removed', async () => {
    const other = await term({ kind: 'genre', name: 'Still Life' })
    await expect(change(other.id, { slug: 'still', kind: 'medium' })).resolves.toMatchObject({ slug: 'still', kind: 'medium' })
    await expect(cms.delete({ collection: 'taxonomyTerms', id: other.id })).resolves.toBeTruthy()
  })
})

describe('review findings', () => {
  const bulk = (collection: CollectionSlug, ids: number[], data: Record<string, unknown>, options: Record<string, unknown> = {}) =>
    cms.update({ collection, where: { id: { in: ids } }, locale: 'en', depth: 0, data: data as never, ...options })

  it('publishes the drafted address, not the older public one, in a bulk publish', async () => {
    const work = await artwork('Bulk First Name')
    await save('artworks', work.id, { slug: 'bulk-drafted-name' })
    const result = await bulk('artworks', [work.id], { _status: 'published' })
    expect(result.errors).toHaveLength(0)
    await expect(cms.findByID({ collection: 'artworks', id: work.id, depth: 0 })).resolves.toMatchObject({ slug: 'bulk-drafted-name', _status: 'published' })
  })

  it('gives one bulk update only one record with a typed address', async () => {
    const ids = [(await artwork('Bulk One')).id, (await artwork('Bulk Two')).id]
    const result = await bulk('artworks', ids, { slug: 'bulk-shared' }, { draft: true })
    expect(result.errors).toHaveLength(1)
    const slugs = await Promise.all(ids.map((id) => draftSlug('artworks', id)))
    expect(slugs.filter((slug) => slug === 'bulk-shared')).toHaveLength(1)
  })

  it('numbers addresses regenerated by one bulk update', async () => {
    const ids = [(await artwork('Regen One')).id, (await artwork('Regen Two')).id]
    const result = await bulk('artworks', ids, { title: 'Regen Same' }, { draft: true, req: { query: { regenerateSlug: 'true' } } })
    expect(result.errors).toHaveLength(0)
    const slugs = await Promise.all(ids.map((id) => draftSlug('artworks', id)))
    expect(slugs.sort()).toEqual(['regen-same', 'regen-same-2'])
  })

  it('does not take the year of a term from the request', async () => {
    const year = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCFullYear()
    const made = await cms.create({ collection: 'taxonomyTerms', locale: 'zh', depth: 0, data: { kind: 'support', name: '绢本' } as never }) as unknown as Doc
    const renewed = await cms.update({ collection: 'taxonomyTerms', id: made.id, locale: 'zh', depth: 0, data: { createdAt: '1999-01-01T00:00:00.000Z' } as never, req: { query: { regenerateSlug: 'true' } } }) as unknown as Doc
    expect(renewed.slug).toMatch(new RegExp(`^${year}-\\d+$`))
  })

  it('does not regenerate from a date the same request clears', async () => {
    const work = await create('artworks', { title: '清除日期', dateValue: '1961', datePrecision: 'year' }, 'zh')
    const renewed = await save('artworks', work.id, { dateValue: null, datePrecision: null }, { req: { query: { regenerateSlug: 'true' } } })
    expect(renewed.slug).toMatch(/^[0-9a-f]{8}$/)
  })

  it('gives a copy of a fixed genre its own address, which is not locked', async () => {
    const existing = await cms.find({ collection: 'taxonomyTerms', where: { and: [{ kind: { equals: 'genre' } }, { slug: { equals: 'abstract' } }] }, depth: 0 })
    const id = existing.docs[0]?.id ?? (await cms.create({ collection: 'taxonomyTerms', locale: 'en', depth: 0, data: { kind: 'genre', name: 'Abstract' } as never })).id
    const copy = await cms.duplicate({ collection: 'taxonomyTerms', id, depth: 0 }) as unknown as Doc
    expect(copy.slug).toMatch(/^abstract-[0-9a-f]{8}$/)
    await expect(cms.update({ collection: 'taxonomyTerms', id: copy.id, locale: 'en', depth: 0, data: { name: 'Abstract copy', slug: copy.slug, kind: 'genre' } as never })).resolves.toMatchObject({ slug: copy.slug })
    await expect(cms.delete({ collection: 'taxonomyTerms', id: copy.id })).resolves.toBeTruthy()
  })
})

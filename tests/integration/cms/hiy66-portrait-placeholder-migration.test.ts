import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Migration, Payload } from 'payload'
import { HomePage } from '../../../src/globals/home'
import { getArchive } from '../../../src/lib/content/archive'
import { portraitWork } from '../../../src/lib/content/home'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('hiy66_portrait_placeholder'))
const slug = 'details-pending-portrait-5'

describe('HIY-66 A25 migration: placeholder portrait artwork', () => {
  let cms: Payload
  let figureTerm: number
  let plate: number

  const rows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]
  const args = () => ({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} }) as never
  const up = () => migrations[position].up(args())
  const down = () => migrations[position].down(args())
  const mediaDir = () => process.env.MEDIA_DIR as string

  const placeholder = async () => (await cms.find({
    collection: 'artworks', where: { slug: { equals: slug } }, locale: 'all', fallbackLocale: false, depth: 1, draft: false,
  })).docs[0]
  const mediaOf = (doc: Awaited<ReturnType<typeof placeholder>>) => (doc.images as unknown as { id: number; filename: string }[])[0]

  async function figure(title: string, displayOrder: number, publish = true) {
    const { id } = await cms.create({ collection: 'artworks', locale: 'zh', draft: true, data: { title: `${title}中`, slug: title, genre: [figureTerm], images: [plate], displayOrder } })
    if (publish) await cms.update({ collection: 'artworks', id, locale: 'en', publishAllLocales: true, data: { title, _status: 'published' } })
    return id
  }

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
    const sharp = (await import('sharp')).default
    const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#777' } }).png().toBuffer()
    plate = (await cms.create({ collection: 'media', data: { alt: 'Plate' }, file: { data, mimetype: 'image/png', name: 'plate.png', size: data.length } })).id
    figureTerm = (await cms.create({ collection: 'taxonomyTerms', data: { kind: 'genre', slug: 'figure', name: 'Figure' } })).id
  })

  beforeEach(async () => {
    await down()
    await cms.delete({ collection: 'artworks', where: { id: { exists: true } } })
    await figure('one', 5)
    await figure('two', 6)
    await figure('three', 7)
    await figure('four', 13)
  })

  afterAll(async () => { await cms?.destroy() })

  it('is chained to the 23rd migration', () => {
    expect(migrations[position - 1]?.name).toBe('20270101_203132_hiy66_about_sections')
    const read = (name: string) => JSON.parse(readFileSync(resolve(`src/migrations/${name}.json`), 'utf8')) as { id: string; prevId: string }
    expect(read(migrations[position].name).prevId).toBe(read(migrations[position - 1].name).id)
  })

  it('creates one published placeholder in 5th place, inventing no facts', async () => {
    await up()
    await up()

    const found = await cms.find({ collection: 'artworks', where: { slug: { equals: slug } } })
    expect(found.totalDocs).toBe(1)
    const doc = await placeholder()
    expect(doc.title).toEqual({ zh: '资料待补（第 5 件肖像）', en: 'Details Pending (5th Portrait)' })
    expect(doc._status).toEqual({ zh: 'published', en: 'published' })
    expect(doc.displayOrder).toBe(14)
    expect(doc.sizeBucket).toBe('unknown')
    for (const field of ['dateValue', 'datePrecision', 'year', 'height', 'width', 'depth', 'catalogueNumber'] as const) expect(doc[field] ?? null).toBeNull()
    expect(doc.medium ?? []).toEqual([])
    expect(doc.support ?? []).toEqual([])
    expect((doc.genre as unknown as { slug: string }[]).map((term) => term.slug)).toEqual(['figure'])

    const media = await cms.findByID({ collection: 'media', id: mediaOf(doc).id, locale: 'all', depth: 0 })
    expect(media.alt).toEqual({ zh: '资料待补', en: 'Details pending' })
    expect(media.caption).toEqual({ zh: '资料待补，等待工作室提供真实档案。', en: 'Details pending — awaiting the studio archive.' })
    expect(existsSync(join(mediaDir(), media.filename as string))).toBe(true)
    const pixel = await (await import('sharp')).default(join(mediaDir(), media.filename as string)).raw().toBuffer()
    expect([...pixel.subarray(0, 3)]).toEqual([229, 229, 229])

    for (const locale of ['en', 'zh'] as const) {
      expect(portraitWork((await getArchive(locale)).entries)?.slug).toBe(slug)
    }
  })

  it('leaves a record the admin can read and save again with the blanks left blank', async () => {
    await up()
    const { id } = await placeholder()
    const draft = await cms.findByID({ collection: 'artworks', id, locale: 'zh', draft: true, depth: 0 })
    expect(draft).toMatchObject({ title: '资料待补（第 5 件肖像）', _status: 'published' })
    expect(draft.images).toHaveLength(1)
    const versions = await cms.findVersions({ collection: 'artworks', where: { parent: { equals: id } } })
    expect(versions.totalDocs).toBe(1)
    await expect(cms.update({ collection: 'artworks', id, locale: 'en', publishAllLocales: true, data: { _status: 'published' } })).resolves.toMatchObject({ sizeBucket: 'unknown' })
  })

  it.each([
    ['fewer than 4 published figure works', async () => { await cms.delete({ collection: 'artworks', where: { slug: { equals: 'four' } } }) }],
    ['5 published figure works', async () => { await figure('five', 14) }],
  ])('creates nothing with %s', async (_, arrange) => {
    await arrange()
    const before = (await rows('SELECT COUNT(*) AS total FROM media'))[0].total
    await up()
    expect((await cms.find({ collection: 'artworks', where: { slug: { equals: slug } }, draft: true })).totalDocs).toBe(0)
    expect((await rows('SELECT COUNT(*) AS total FROM media'))[0].total).toBe(before)
  })

  it('does not count unpublished figure works', async () => {
    await figure('draft-only', 20, false)
    await up()
    expect((await placeholder()).displayOrder).toBe(21)
  })

  it('down() removes an untouched placeholder, its image and its files', async () => {
    await up()
    const doc = await placeholder()
    const { filename, id: mediaId } = mediaOf(doc)
    await down()
    expect((await cms.find({ collection: 'artworks', where: { slug: { equals: slug } }, draft: true })).totalDocs).toBe(0)
    expect(await rows(`SELECT id FROM _artworks_v WHERE parent_id IS NULL OR parent_id = ${doc.id}`)).toEqual([])
    expect(await rows(`SELECT id FROM media WHERE id = ${mediaId}`)).toEqual([])
    expect(existsSync(join(mediaDir(), filename))).toBe(false)
    expect(await rows(`SELECT key FROM payload_kv WHERE key = 'hiy66:portrait-placeholder'`)).toEqual([])
  })

  it('down() still removes a placeholder that was only saved again unchanged', async () => {
    await up()
    const { id } = await placeholder()
    await cms.update({ collection: 'artworks', id, locale: 'en', publishAllLocales: true, data: { _status: 'published' } })
    await down()
    expect((await cms.find({ collection: 'artworks', where: { slug: { equals: slug } }, draft: true })).totalDocs).toBe(0)
  })

  it.each([
    ['a real title', (id: number) => cms.update({ collection: 'artworks', id, locale: 'en', publishAllLocales: true, data: { title: 'Real portrait', _status: 'published' } })],
    ['a real size', (id: number) => cms.update({ collection: 'artworks', id, locale: 'en', publishAllLocales: true, data: { height: 90, width: 60, _status: 'published' } })],
    ['a real image', (id: number) => cms.update({ collection: 'artworks', id, locale: 'en', publishAllLocales: true, data: { images: [plate], _status: 'published' } })],
    ['real text only in a saved draft', (id: number) => cms.update({ collection: 'artworks', id, locale: 'zh', draft: true, data: { title: '真实肖像' } })],
    ['a new image caption', async () => cms.update({ collection: 'media', id: mediaOf(await placeholder()).id, locale: 'zh', data: { caption: '真实图注' } })],
  ])('down() keeps a record that has received %s', async (_, edit) => {
    await up()
    const doc = await placeholder()
    await edit(doc.id)
    await down()
    expect((await cms.find({ collection: 'artworks', where: { id: { equals: doc.id } }, draft: true })).totalDocs).toBe(1)
    expect(existsSync(join(mediaDir(), mediaOf(doc).filename))).toBe(true)
  })

  it.each([
    ['published', false],
    ['saved as a draft', true],
  ])('down() keeps the record while a home page selection %s holds it', async (_, draft) => {
    await up()
    const { id } = await placeholder()
    await cms.updateGlobal({ slug: 'homePage', draft, data: { figureWorks: [id], _status: draft ? 'draft' : 'published' } })
    await down()
    expect((await cms.find({ collection: 'artworks', where: { id: { equals: id } }, draft: true })).totalDocs).toBe(1)
    await cms.updateGlobal({ slug: 'homePage', data: { figureWorks: [], _status: 'published' } })
  })

  it('down() keeps the image when it appears inside a text body', async () => {
    await up()
    const { id: mediaId, filename } = mediaOf(await placeholder())
    const other = await figure('other', 30, false)
    const upload = { type: 'upload', version: 3, format: '', id: 'a1', fields: null, relationTo: 'media', value: mediaId }
    await cms.update({ collection: 'artworks', id: other, draft: true, locale: 'zh', data: { body: { root: { type: 'root', version: 1, format: '', indent: 0, direction: null, children: [upload] } } } })
    await down()
    expect(await rows(`SELECT id FROM media WHERE id = ${mediaId}`)).toHaveLength(1)
    expect(existsSync(join(mediaDir(), filename))).toBe(true)
  })

  it('down() is not stopped by an edit lock left on the untouched placeholder', async () => {
    await up()
    const { id } = await placeholder()
    const user = await cms.create({ collection: 'users', data: { email: `lock-${id}-${Date.now()}@example.test`, password: 'A25-lock-test-password', role: 'admin' } })
    await cms.create({ collection: 'payload-locked-documents', data: { document: { relationTo: 'artworks', value: id }, user: { relationTo: 'users', value: user.id } } })
    await down()
    expect((await cms.find({ collection: 'artworks', where: { id: { equals: id } }, draft: true })).totalDocs).toBe(0)
  })

  it('down() keeps the image when something else uses it', async () => {
    await up()
    const { id: mediaId, filename } = mediaOf(await placeholder())
    const other = await figure('other', 30, false)
    await cms.update({ collection: 'artworks', id: other, draft: true, data: { images: [mediaId] } })
    await down()
    expect((await cms.find({ collection: 'artworks', where: { slug: { equals: slug } }, draft: true })).totalDocs).toBe(0)
    expect(await rows(`SELECT id FROM media WHERE id = ${mediaId}`)).toHaveLength(1)
    expect(existsSync(join(mediaDir(), filename))).toBe(true)
  })
})

describe('HIY-66 A25: the manual portrait field is retired', () => {
  it('keeps the stored field but offers no input, and explains the new rule', () => {
    const flat = JSON.stringify(HomePage.fields)
    expect(flat).toContain('"name":"featuredPortrait"')
    const find = (fields: unknown[]): { admin?: { components?: { Field?: unknown } } } | undefined => {
      for (const field of fields as { name?: string; fields?: unknown[]; tabs?: { fields: unknown[] }[] }[]) {
        if (field.name === 'featuredPortrait') return field as never
        const inner = find(field.fields ?? []) ?? find(field.tabs?.flatMap((tab) => tab.fields) ?? [])
        if (inner) return inner
      }
      return undefined
    }
    expect(find(HomePage.fields)?.admin?.components?.Field).toBe('/components/admin/NoField#NoField')
    expect(flat).toContain('/components/admin/PortraitNotice#PortraitNotice')
  })
})

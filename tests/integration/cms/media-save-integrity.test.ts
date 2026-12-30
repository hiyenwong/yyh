import { afterAll, beforeAll, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { GET, PATCH } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

// Payload replaces an image's file before its own field validation and document-lock check run, so a
// refused save used to delete the old file and its derived sizes first. The media collection refuses
// those saves in beforeOperation instead; these cases pin that a refused save changes nothing — record,
// references, actual SQL rows, every byte on disk — and an accepted save still works end to end.
// What is not covered: a failure after the early checks (a DB error late in the operation) can still
// leave generated files behind; closing that window is a separate piece of work.
let cms: Awaited<ReturnType<typeof getPayloadClient>>
let token: string
let otherID: number
const origin = 'http://localhost:3000'

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'hiy73@example.test', password: 'temporary-local-test-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor' } })
  token = (await cms.login({ collection: 'users', data: account })).token!
  otherID = (await cms.create({ collection: 'users', data: { email: 'other@example.test', password: account.password, role: 'editor' } })).id
})
afterAll(async () => { await cms?.destroy() })

const dir = () => String((cms.collections.media.config.upload as { staticDir: string }).staticDir)
const plate = async (name: string, color = '#787878') => {
  const data = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: color } })
    .composite([{ input: await sharp({ create: { width: 900, height: 900, channels: 3, background: '#3399aa' } }).png().toBuffer(), top: 200, left: 100 }]).png().toBuffer()
  return { name, data, size: data.length, mimetype: 'image/png' }
}
async function hashes() {
  const names = (await readdir(dir())).sort()
  return Object.fromEntries(await Promise.all(names.map(async name => [name, createHash('sha256').update(await readFile(join(dir(), name))).digest('hex')])))
}
type WithFiles = { filename?: unknown; sizes?: unknown }
const fileNames = (doc: unknown): string[] => {
  const sizes = typeof (doc as WithFiles).sizes === 'object' && (doc as WithFiles).sizes !== null ? Object.values((doc as WithFiles).sizes as Record<string, unknown>) : []
  return [(doc as WithFiles).filename, ...sizes.map(size => (typeof size === 'object' && size !== null ? (size as { filename?: unknown }).filename : undefined))]
    .filter((name): name is string => typeof name === 'string')
}
async function snap(id: number, ref: number) {
  const db = (cms.db as unknown as SQLiteAdapter).drizzle
  const tables = await db.all(sql.raw("SELECT m.name AS tbl, f.\"from\" AS col FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f.\"table\" = 'media' ORDER BY 1, 2")) as { tbl: string; col: string }[]
  const raw = {
    media: await db.all(sql.raw(`SELECT * FROM media WHERE id = ${Number(id)}`)),
    locales: await db.all(sql.raw(`SELECT * FROM media_locales WHERE _parent_id = ${Number(id)} ORDER BY id`)),
    references: Object.fromEntries(await Promise.all(tables.filter(t => t.tbl !== 'media_locales').map(async t => [`${t.tbl}.${t.col}`, await db.all(sql.raw(`SELECT * FROM "${t.tbl}" WHERE "${t.col}" = ${Number(id)} ORDER BY rowid`))]))),
  }
  return {
    raw,
    doc: await cms.findByID({ collection: 'media', id, locale: 'all', depth: 0, fallbackLocale: false }),
    ref: await cms.findByID({ collection: 'artworks', id: ref, draft: true, depth: 0 }),
    hashes: await hashes(),
  }
}
const edits = 'uploadEdits[crop][x]=0&uploadEdits[crop][y]=0&uploadEdits[crop][width]=50&uploadEdits[crop][height]=50&uploadEdits[heightInPixels]=800&uploadEdits[widthInPixels]=1200&uploadEdits[focalPoint][x]=50&uploadEdits[focalPoint][y]=50'
const cases = [
  { name: 'replacement-empty-alt', file: true, data: { alt: '' }, status: 400 },
  { name: 'crop-empty-alt', query: edits, data: { alt: '' }, status: 400 },
  { name: 'replacement-invalid-image', invalid: true, file: true, data: { alt: 'valid' }, status: 400 },
  { name: 'replacement-locked', lock: true, file: true, data: { alt: 'valid' }, status: 423 },
  { name: 'crop-locked', lock: true, query: edits, data: { alt: 'valid' }, status: 423 },
  { name: 'replacement-all-empty-alt', file: true, locale: 'all', data: { alt: { en: '' } }, status: 400 },
  { name: 'crop-all-empty-alt', locale: 'all', query: edits, data: { alt: { en: '' } }, status: 400 },
  { name: 'replacement-zh-omitted-alt-empty-en', crossLanguage: true, file: true, locale: 'zh', data: {}, status: 200 },
  { name: 'replacement-success', file: true, data: { alt: 'new alt' }, status: 200 },
  { name: 'crop-success', query: edits, data: { alt: 'new alt' }, status: 200 },
  { name: 'focal-empty-alt', query: 'uploadEdits[focalPoint][x]=25&uploadEdits[focalPoint][y]=75&uploadEdits[heightInPixels]=1600&uploadEdits[widthInPixels]=2400', data: { alt: '' }, status: 400 },
  { name: 'metadata-empty-alt', data: { alt: '' }, status: 400 },
  { name: 'metadata-locked', lock: true, data: { alt: 'valid' }, status: 423 },
  { name: 'focal-locked', lock: true, query: 'uploadEdits[focalPoint][x]=25&uploadEdits[focalPoint][y]=75&uploadEdits[heightInPixels]=1600&uploadEdits[widthInPixels]=2400', data: { alt: 'valid' }, status: 423 },
  { name: 'crop-invalid-geometry', query: edits.replace('widthInPixels]=1200', 'widthInPixels]=9000'), data: { alt: 'valid' }, status: 400 },
  { name: 'replacement-no-locale-empty-alt', locale: '', file: true, data: { alt: '' }, status: 400 },
  { name: 'replacement-stale-baseline', stale: true, file: true, data: { alt: 'My stale edit', _orig_alt: 'Original alt' }, status: 409 },
  { name: 'crop-stale-baseline', stale: true, query: edits, data: { alt: 'My stale edit', _orig_alt: 'Original alt' }, status: 409 },
]
it.each(cases)('$name', async c => {
  const created = await cms.create({ collection: 'media', locale: 'en', file: await plate(`${c.name}.png`), data: { alt: 'Original alt', credit: 'local synthetic' } })
  await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '原替代文字' } })
  const art = await cms.create({ collection: 'artworks', draft: true, data: { title: c.name, images: [created.id] } })
  if (c.stale) await cms.update({ collection: 'media', id: created.id, locale: 'en', data: { alt: 'Other editor changed this' } })
  if (c.lock) await cms.create({ collection: 'payload-locked-documents', data: { document: { relationTo: 'media', value: created.id }, user: { relationTo: 'users', value: otherID } } })
  // Model a legacy record with an empty non-request locale; the request itself omits alt.
  if (c.crossLanguage) await (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(`UPDATE media_locales SET alt = '' WHERE _parent_id = ${Number(created.id)} AND _locale = 'en'`))
  const before = await snap(created.id, art.id)
  if (c.crossLanguage) expect(before.doc.alt).toEqual({ en: '', zh: '原替代文字' })
  const headers: Record<string, string> = { Origin: origin, Authorization: `JWT ${token}` }
  let body: BodyInit
  if (c.file) {
    const file = await plate(`new-${c.name}.png`, '#aa2222')
    const form = new FormData()
    form.set('_payload', JSON.stringify(c.data))
    form.set('file', new Blob([c.invalid ? new TextEncoder().encode('not an image') : new Uint8Array(file.data)], { type: 'image/png' }), file.name)
    body = form
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(c.data)
  }
  const url = new URL(`/api/media/${created.id}?${c.locale === '' ? '' : `locale=${c.locale ?? 'en'}&`}${c.query ?? ''}`, origin)
  const response = await PATCH(new Request(url, { method: 'PATCH', body, headers }), { params: Promise.resolve({ slug: ['media', String(created.id)] }) })
  const responseBody = await response.json()
  if (c.lock) expect(responseBody.errors[0].message).toBe('Document locked. Another user is editing this record. You cannot save changes right now. Try again later.')
  const after = await snap(created.id, art.id)
  const oldNames = fileNames(before.doc)
  const currentNames = fileNames(after.doc)
  const visitor: Record<string, number> = {}
  for (const name of new Set([...oldNames, ...currentNames])) {
    const u = new URL(`/api/media/file/${name}`, origin)
    visitor[name] = (await GET(new Request(u), { params: Promise.resolve({ slug: ['media', 'file', name] }) })).status
  }
  expect(response.status).toBe(c.status)
  if (response.status >= 400) {
    expect(after.doc, 'rejected update preserves media row').toEqual(before.doc)
    expect(after.ref, 'rejected update preserves relation').toEqual(before.ref)
    expect(after.raw, 'rejected update preserves actual SQL rows and all media foreign keys').toEqual(before.raw)
    expect(after.hashes, 'rejected update preserves every byte and filename').toEqual(before.hashes)
    for (const name of oldNames) expect(visitor[name], `${name} still served`).toBe(200)
  } else {
    const newNames = fileNames(after.doc)
    expect(after.ref.images).toEqual(before.ref.images)
    expect(newNames.every(n => !!after.hashes[n])).toBe(true)
    expect(newNames.every(n => visitor[n] === 200)).toBe(true)
    if (c.crossLanguage) expect(after.doc.alt).toEqual(before.doc.alt)
    else expect(after.doc.alt).not.toEqual(before.doc.alt)
    if (c.file) {
      expect(after.doc.filename).not.toBe(before.doc.filename)
      for (const name of oldNames) expect(after.hashes[name], `${name} removed after replacement`).toBeUndefined()
      expect(Object.keys(after.hashes).filter(name => !(name in before.hashes)).sort()).toEqual(newNames.slice().sort())
    }
    if (c.query) expect([after.doc.width, after.doc.height]).toEqual([1200, 800])
  }
})

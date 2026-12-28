import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { GET, PATCH } from '../../../src/app/(payload)/api/[...slug]/route'
import { getPayloadClient } from '../../../src/lib/payload/server'

// Payload replaces the file of an image before the collection's own checks run. A save that is refused
// must therefore be refused first, or the old file is gone and the record points at nothing.
let cms: Payload
let user: unknown
let token = ''
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const account = { email: 'upload-refusals@example.test', password: 'long-enough-password' }
  await cms.create({ collection: 'users', data: { ...account, role: 'editor' } })
  const login = await cms.login({ collection: 'users', data: account })
  user = login.user
  token = login.token ?? ''
})
afterAll(async () => { await cms?.destroy() })

const plate = async (name: string, color = '#777') => sharp({ create: { width: 2400, height: 1600, channels: 3, background: color } }).png().toBuffer().then((data) => ({ data, mimetype: 'image/png', name, size: data.length }))
const directory = () => String((cms.collections.media.config.upload as { staticDir: string }).staticDir)
const files = () => { try { return readdirSync(directory()).sort() } catch { return [] } }
type Stored = { filename: string; sizes?: Record<string, { filename?: string | null }>; alt: Record<string, string | null> }
const stored = async (id: number | string) => cms.findByID({ collection: 'media', id, locale: 'all', depth: 0 }) as unknown as Stored
const filesOf = (doc: Stored) => [doc.filename, ...Object.values(doc.sizes ?? {}).map((size) => size.filename)].filter((name): name is string => Boolean(name))
const visitorStatus = async (filename: string) => {
  const url = new URL(`/api/media/file/${filename}`, origin)
  const response = await GET(new Request(url, { headers: { Origin: origin } }), { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) })
  return response.status
}
const sent = (name: string, zh: unknown, opened: unknown, en: unknown, enOpened: unknown) => ({ [name]: zh, [`_orig_${name}`]: opened, [`_other_${name}`]: en, [`_base_${name}`]: enOpened })

async function seed(name: string, withEnglish = true) {
  const created = await cms.create({
    collection: 'media', locale: 'zh', user: user as never, overrideAccess: false,
    data: { alt: '原中文', caption: '原说明', credit: 'S', copyright: 'S', ...(withEnglish && { _other_alt: 'Orig en', _other_caption: 'Orig caption' }) } as never,
    file: await plate(name),
  })
  return created.id
}

describe('an image saved with a new file that is refused', () => {
  const refusedWith = async (id: number | string, data: Record<string, unknown>, expected: RegExp | Record<string, unknown>, locale: 'zh' | 'en' = 'zh') => {
    const before = await stored(id)
    const filesBefore = files()
    const attempt = plate(`new-${Math.random().toString(36).slice(2)}.png`, '#a33').then((file) =>
      cms.update({ collection: 'media', id, locale, user: user as never, overrideAccess: false, data: data as never, file }))
    if (expected instanceof RegExp) await expect(attempt).rejects.toThrow(expected)
    else await expect(attempt).rejects.toMatchObject(expected)
    const after = await stored(id)
    // The old file and every size are still there, nothing new was left behind, and a visitor can still read the image.
    expect(after.filename).toBe(before.filename)
    expect(filesOf(after)).toEqual(filesOf(before))
    for (const name of filesOf(before)) expect(existsSync(join(directory(), name)), name).toBe(true)
    expect(files()).toEqual(filesBefore)
    expect(await visitorStatus(before.filename)).toBe(200)
  }

  it('keeps the old file when someone else changed the Chinese alternative text and the page changed it too', async () => {
    const id = await seed('conflict-zh.png')
    await cms.update({ collection: 'media', id, locale: 'zh', data: { alt: '别人改的' } as never })
    await refusedWith(id, sent('alt', '我也改', '原中文', 'Orig en', 'Orig en'), /Chinese was changed by someone else/)
  })

  it('keeps the old file when someone else changed the English alternative text and the page changed it too', async () => {
    const id = await seed('conflict-en.png')
    await cms.update({ collection: 'media', id, locale: 'en', data: { alt: 'Someone elses' } as never })
    await refusedWith(id, sent('alt', '原中文', '原中文', 'Mine', 'Orig en'), /English was changed by someone else/)
  })

  it('keeps the old file when the image has no English alternative text and only an English caption comes with the new file', async () => {
    const id = await seed('no-english.png', false)
    await refusedWith(id, { alt: '原中文', ...sent('caption', '原说明', '原说明', 'English caption', null) }, { data: { errors: [{ path: '_other_alt' }] } })
  })

  it('keeps the old file when the Chinese alternative text is cleared', async () => {
    const id = await seed('cleared.png')
    await refusedWith(id, { alt: '' }, { data: { errors: [{ path: 'alt' }] } })
  })

  it('keeps the old file when the image has no Chinese alternative text yet and the form only sends the new file', async () => {
    const created = await cms.create({ collection: 'media', locale: 'en', user: user as never, overrideAccess: false, data: { alt: 'Only English' } as never, file: await plate('english-only.png') })
    await refusedWith(created.id, {}, { data: { errors: [{ path: 'alt', label: 'Alternative Text — Chinese' }] } })
  })

  it('keeps the old file when the image has only Chinese alternative text and a file comes in English', async () => {
    const id = await seed('chinese-only.png', false)
    await refusedWith(id, {}, { data: { errors: [{ path: 'alt', label: 'Alternative Text — English' }] } }, 'en')
  })

  it('keeps the old file when the image has only Chinese alternative text and the request names no language', async () => {
    const id = await seed('chinese-only-default.png', false)
    const before = await stored(id)
    const body = new FormData()
    body.set('_payload', JSON.stringify({}))
    const file = await plate('replacement.png', '#a33')
    body.set('file', new Blob([new Uint8Array(file.data)], { type: 'image/png' }), file.name)
    const url = new URL(`/api/media/${id}`, origin)
    const response = await PATCH(new Request(url, { method: 'PATCH', body, headers: { Origin: origin, Authorization: `JWT ${token}`, 'Accept-Language': 'zh' } }), { params: Promise.resolve({ slug: ['media', String(id)] }) })
    expect(response.status).toBe(400)
    expect(JSON.stringify(await response.json())).toContain('替代文字 — 英文')
    expect(filesOf(await stored(id))).toEqual(filesOf(before))
    for (const name of filesOf(before)) expect(existsSync(join(directory(), name)), name).toBe(true)
    expect(await visitorStatus(before.filename)).toBe(200)
  })

  it('replaces the file when the English text was filled in by someone else while the page sent it empty', async () => {
    const id = await seed('filled-meanwhile.png', false)
    await cms.update({ collection: 'media', id, locale: 'en', data: { alt: 'Added by someone' } as never })
    const before = await stored(id)
    await cms.update({ collection: 'media', id, locale: 'en', user: user as never, overrideAccess: false, data: { alt: null, _orig_alt: null } as never, file: await plate('filled-new.png', '#3a3') })
    const after = await stored(id)
    expect(after.filename).not.toBe(before.filename)
    expect(after.alt.en).toBe('Added by someone')
  })

  it('refuses a file for several images at once', async () => {
    await seed('bulk-a.png')
    const before = files()
    const body = new FormData()
    body.set('_payload', JSON.stringify({ caption: 'x' }))
    const file = await plate('bulk.png', '#a33')
    body.set('file', new Blob([new Uint8Array(file.data)], { type: 'image/png' }), file.name)
    const url = new URL('/api/media?where[credit][equals]=S', origin)
    const response = await PATCH(new Request(url, { method: 'PATCH', body, headers: { Origin: origin, Authorization: `JWT ${token}`, 'Accept-Language': 'zh' } }), { params: Promise.resolve({ slug: ['media'] }) })
    expect(response.status).toBe(400)
    expect(JSON.stringify(await response.json())).toContain('一次只能更换一张图片的文件。')
    expect(files()).toEqual(before)
  })

  it('still replaces the file when the save is fine', async () => {
    const id = await seed('fine.png')
    const before = await stored(id)
    await cms.update({ collection: 'media', id, locale: 'zh', user: user as never, overrideAccess: false, data: sent('alt', '新中文', '原中文', 'New en', 'Orig en') as never, file: await plate('fine-new.png', '#3a3') })
    const after = await stored(id)
    expect(after.filename).not.toBe(before.filename)
    expect(after.alt).toMatchObject({ zh: '新中文', en: 'New en' })
    for (const name of filesOf(after)) expect(existsSync(join(directory(), name)), name).toBe(true)
    expect(await visitorStatus(after.filename)).toBe(200)
  })

  it('leaves a request without a user, or for a record that is not there, to Payload', async () => {
    const id = await seed('anonymous.png')
    const url = (target: number) => new URL(`/api/media/${target}`, origin)
    const patch = (target: number) => PATCH(new Request(url(target), { method: 'PATCH', body: JSON.stringify({ alt: 'x' }), headers: { 'Content-Type': 'application/json', Origin: origin } }), { params: Promise.resolve({ slug: ['media', String(target)] }) })
    expect((await patch(Number(id))).status).toBe(403)
    expect((await patch(999999)).status).toBe(403)
    await expect(cms.update({ collection: 'media', id: 999999, locale: 'zh', user: user as never, overrideAccess: false, data: { alt: 'x' } as never })).rejects.toMatchObject({ status: 404 })
  })
})

// The form sends each text four times (Chinese, its original, the English copy and its baseline), so a long
// bilingual body in a multipart request is far above the default limit of one field.
describe('an article saved with a long bilingual body in a multipart request', () => {
  const rich = (text: string) => ({ root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', children: [{ type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text }] }] } })
  it('is accepted: about 312 KB of text in each language', async () => {
    // The page was opened with long texts in both languages, so it sends them back as originals as well.
    const [oldZh, oldEn] = [rich('旧'.repeat(104_000)), rich('o'.repeat(312_000))]
    const article = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug: 'long-body', title: '长', body: oldZh, _other_title: 'Long', _other_body: oldEn } as never })
    const zh = rich('长'.repeat(104_000))
    const en = rich('e'.repeat(312_000))
    const body = new FormData()
    body.set('_payload', JSON.stringify({ body: zh, _orig_body: oldZh, _other_body: en, _base_body: oldEn }))
    const url = new URL(`/api/articles/${article.id}?locale=zh&draft=true`, origin)
    const response = await PATCH(new Request(url, { method: 'PATCH', body, headers: { Origin: origin, Authorization: `JWT ${token}` } }), { params: Promise.resolve({ slug: ['articles', String(article.id)] }) })
    expect(response.status, await response.clone().text().then((text) => text.slice(0, 300))).toBe(200)
    const saved = await cms.findByID({ collection: 'articles', id: article.id, locale: 'all', draft: true, depth: 0 }) as unknown as { body: Record<'zh' | 'en', unknown> }
    expect([Buffer.byteLength(JSON.stringify(saved.body.zh)) > 300_000, Buffer.byteLength(JSON.stringify(saved.body.en)) > 300_000]).toEqual([true, true])
  })
})

// Payload makes the files again from the stored one when the request only crops: that is also a replaced file.
describe('an image that is only cropped', () => {
  const hashes = () => Object.fromEntries(files().map((name) => [name, createHash('sha256').update(readFileSync(join(directory(), name))).digest('hex')]))
  it('keeps every file as it was when the save is refused', async () => {
    const id = await seed('crop-conflict.png')
    await cms.update({ collection: 'media', id, locale: 'zh', data: { alt: '别人改的' } as never })
    const before = await stored(id)
    const hashesBefore = hashes()
    const query = 'locale=zh&uploadEdits[crop][x]=0&uploadEdits[crop][y]=0&uploadEdits[crop][width]=1200&uploadEdits[crop][height]=800&uploadEdits[heightInPixels]=800&uploadEdits[widthInPixels]=1200'
    const url = new URL(`/api/media/${id}?${query}`, origin)
    const response = await PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify(sent('alt', '我也改', '原中文', 'Orig en', 'Orig en')), headers: { 'Content-Type': 'application/json', Origin: origin, Authorization: `JWT ${token}` } }), { params: Promise.resolve({ slug: ['media', String(id)] }) })
    expect(response.status).toBe(409)
    expect(hashes()).toEqual(hashesBefore)
    expect(filesOf(await stored(id))).toEqual(filesOf(before))
    expect(await visitorStatus(before.filename)).toBe(200)
  })
})

// Requests that only a direct call to the interface sends: every language in one request, and an ID that is no number.
describe('an image saved for every language at once', () => {
  const hashes = () => Object.fromEntries(files().map((name) => [name, createHash('sha256').update(readFileSync(join(directory(), name))).digest('hex')]))
  const patch = async (id: string | number, data: unknown, replacement?: Awaited<ReturnType<typeof plate>>) => {
    const url = new URL(`/api/media/${id}?locale=all`, origin)
    const headers: Record<string, string> = { Origin: origin, Authorization: `JWT ${token}`, 'Accept-Language': 'zh' }
    let body: BodyInit
    if (replacement) {
      const form = new FormData()
      form.set('_payload', JSON.stringify(data))
      form.set('file', new Blob([new Uint8Array(replacement.data)], { type: 'image/png' }), replacement.name)
      body = form
    } else {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(data)
    }
    return PATCH(new Request(url, { method: 'PATCH', body, headers }), { params: Promise.resolve({ slug: ['media', String(id)] }) })
  }
  const refusedWithFile = async (id: string | number, data: unknown) => {
    const before = await stored(id)
    const hashesBefore = hashes()
    const response = await patch(id, data, await plate(`all-${Math.random().toString(36).slice(2)}.png`, '#a33'))
    expect(response.status).toBe(400)
    expect(hashes()).toEqual(hashesBefore)
    expect(filesOf(await stored(id))).toEqual(filesOf(before))
    expect(await visitorStatus(before.filename)).toBe(200)
  }

  it('saves a change that leaves the alternative text out, for an image that only has Chinese', async () => {
    const id = await seed('all-chinese-only.png', false)
    const response = await patch(id, { credit: { zh: '新来源' } })
    expect(response.status, await response.clone().text()).toBe(200)
  })

  it('keeps the old file when the Chinese alternative text is sent empty', async () => {
    const id = await seed('all-cleared.png')
    await refusedWithFile(id, { alt: { zh: '' } })
  })

  it('keeps the old file when a Chinese text is sent for an image that has no Chinese alternative text', async () => {
    const created = await cms.create({ collection: 'media', locale: 'en', user: user as never, overrideAccess: false, data: { alt: 'Only English' } as never, file: await plate('all-english-only.png') })
    await refusedWithFile(created.id, { caption: { zh: 'c' } })
  })

  it('answers an ID that is no number with a 400, as Payload does', async () => {
    const response = await patch('abc', { credit: { zh: 'x' } })
    expect(response.status).toBe(400)
  })
})

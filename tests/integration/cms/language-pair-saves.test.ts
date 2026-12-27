import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'

// A page of the edit form saving again and again. What one answer carries is what the page sends next:
// the English text, the baseline it was opened with and the time of the record.
let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

type Answer = Record<string, unknown>
const richText = (text: string) => ({
  root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [
    { type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', children: [
      { type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text },
    ] },
  ] },
})
const textOf = (value: unknown) => JSON.stringify(value)

// What the form sends for a field: its English text and the baseline it was opened with.
const sent = (name: string, english: unknown, baseline: unknown) => ({ [`_other_${name}`]: english, [`_base_${name}`]: baseline })
const plate = async (name: string) => sharp({ create: { width: 20, height: 20, channels: 3, background: '#777' } }).png().toBuffer().then((data) => ({ data, mimetype: 'image/png', name, size: data.length }))

describe('an article saved twice from the same page', () => {
  const english = async (id: number | string, name = 'title') => ((await cms.findByID({ collection: 'articles', id, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })) as unknown as Record<string, Record<string, unknown>>)[name].en
  const start = (slug: string, extra: Record<string, unknown> = {}) => cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug, title: '甲', _other_title: 'A', ...extra } as never })

  it('answers with the time the record was last saved, which includes the English write', async () => {
    const created = await start('twice-time')
    const answer = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '乙', ...sent('title', 'C', 'A') } as never })
    const stored = await cms.findByID({ collection: 'articles', id: created.id, locale: 'zh', draft: true, depth: 0 })
    expect(answer.updatedAt).toBe(stored.updatedAt)
  })

  it('answers with the English it saved as the new baseline', async () => {
    const created = await start('twice-base')
    const answer = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '乙', ...sent('title', 'C', 'A') } as never }) as unknown as Answer
    expect(answer._base_title).toBe('C')
    expect(answer._other_title).toBe('C')
  })

  it('saves a second English change that follows the answer of the first', async () => {
    const created = await start('twice-two')
    const first = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '乙', ...sent('title', 'C', 'A') } as never }) as unknown as Answer
    const second = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '丙', ...sent('title', 'D', first._base_title) } as never }) as unknown as Answer
    expect(await english(created.id)).toBe('D')
    expect(second._base_title).toBe('D')
  })

  it('writes the first text again when the editor goes A, C, A', async () => {
    const created = await start('twice-back')
    const first = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...sent('title', 'C', 'A') } as never }) as unknown as Answer
    const back = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...sent('title', 'A', first._base_title) } as never }) as unknown as Answer
    expect(await english(created.id)).toBe('A')
    expect(back._other_title).toBe('A')
    expect(back._base_title).toBe('A')
  })

  it('moves the baseline of each English text that it wrote or kept', async () => {
    const created = await start('twice-kept', { summary: '摘', _other_summary: 'S' })
    const answer = await cms.update({
      collection: 'articles', id: created.id, locale: 'zh', draft: true,
      data: { title: '乙', ...sent('title', 'A', 'A'), ...sent('summary', 'S2', 'S') } as never,
    }) as unknown as Answer
    expect(answer._base_title).toBe('A')
    expect(answer._base_summary).toBe('S2')
  })

  it('does not call a save of its own a save of someone else, for rich text as well', async () => {
    const created = await start('twice-rich', { _other_body: richText('one') })
    const first = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...sent('body', richText('two'), richText('one')) } as never }) as unknown as Answer
    expect(textOf(first._base_body)).toContain('two')
    const second = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...sent('body', richText('three'), first._base_body) } as never }) as unknown as Answer
    expect(textOf(await english(created.id, 'body'))).toContain('three')
    const back = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...sent('body', richText('one'), second._base_body) } as never }) as unknown as Answer
    expect(textOf(await english(created.id, 'body'))).toContain('one')
    expect(textOf(back._base_body)).toContain('one')
  })

  it('still refuses to hide the English of someone else, whatever the baseline of the page', async () => {
    const created = await start('twice-other')
    const first = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...sent('title', 'C', 'A') } as never }) as unknown as Answer
    await cms.update({ collection: 'articles', id: created.id, locale: 'en', draft: true, data: { title: 'Z' } })
    await expect(cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...sent('title', 'D', first._base_title) } as never }))
      .rejects.toMatchObject({ status: 409 })
    expect(await english(created.id)).toBe('Z')
  })
})

describe('records that save at once, saved twice from the same page', () => {
  it('leaves the baseline alone when the English text fails, so the editor can fix it and save again', async () => {
    const created = await cms.create({ collection: 'media', locale: 'zh', data: { alt: '甲', credit: 'S', copyright: 'S', _other_alt: 'Alt' } as never, file: await plate('twice-fail.png') })
    await expect(cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '乙', ...sent('alt', '', 'Alt') } as never })).rejects.toMatchObject({ data: { errors: [{ path: '_other_alt' }] } })
    const again = await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '乙', ...sent('alt', 'Alt Two', 'Alt') } as never }) as unknown as Answer
    expect(again._base_alt).toBe('Alt Two')
    expect(await cms.findByID({ collection: 'media', id: created.id, locale: 'en', depth: 0 })).toMatchObject({ alt: 'Alt Two' })
  })

  it('keeps an image in step: the time, then the English text back again', async () => {
    const created = await cms.create({ collection: 'media', locale: 'zh', data: { alt: '甲', credit: 'S', copyright: 'S', _other_alt: 'A' } as never, file: await plate('twice-media.png') })
    const first = await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '甲', ...sent('alt', 'C', 'A') } as never }) as unknown as Answer
    expect(first.updatedAt).toBe((await cms.findByID({ collection: 'media', id: created.id, locale: 'zh', depth: 0 })).updatedAt)
    const second = await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '甲', ...sent('alt', 'A', first._base_alt) } as never }) as unknown as Answer
    expect(second._base_alt).toBe('A')
    expect(await cms.findByID({ collection: 'media', id: created.id, locale: 'en', depth: 0 })).toMatchObject({ alt: 'A' })
  })

  it('keeps a taxonomy term in step', async () => {
    const term = await cms.create({ collection: 'taxonomyTerms', locale: 'zh', data: { kind: 'genre', slug: 'twice-genre', name: '甲', _other_name: 'A' } as never })
    const first = await cms.update({ collection: 'taxonomyTerms', id: term.id, locale: 'zh', data: { name: '甲', ...sent('name', 'C', 'A') } as never }) as unknown as Answer
    expect(first.updatedAt).toBe((await cms.findByID({ collection: 'taxonomyTerms', id: term.id, locale: 'zh', depth: 0 })).updatedAt)
    const second = await cms.update({ collection: 'taxonomyTerms', id: term.id, locale: 'zh', data: { name: '甲', ...sent('name', 'A', first._base_name) } as never }) as unknown as Answer
    expect(second._base_name).toBe('A')
  })

  it('keeps the About page in step', async () => {
    const form = (english: string, baseline: unknown) => ({ quote: '语', ...sent('quote', english, baseline) })
    await cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: { quote: '语', _other_quote: 'A' } as never })
    const first = await cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: form('C', 'A') as never }) as unknown as Answer
    expect(first.updatedAt).toBe((await cms.findGlobal({ slug: 'aboutPage', locale: 'zh', depth: 0 })).updatedAt)
    expect(first._base_quote).toBe('C')
    const second = await cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: form('A', first._base_quote) as never }) as unknown as Answer
    expect(second._base_quote).toBe('A')
  })

  it('keeps the site settings in step, with the search engine text in its group', async () => {
    const form = (english: string, baseline: unknown) => ({ seo: { title: '搜', _other_title: english, _base_title: baseline } })
    await cms.updateGlobal({ slug: 'siteSettings', locale: 'zh', data: { seo: { title: '搜', _other_title: 'A' } } as never })
    const first = await cms.updateGlobal({ slug: 'siteSettings', locale: 'zh', data: form('C', 'A') as never }) as unknown as { updatedAt: string; seo: Answer }
    expect(first.updatedAt).toBe((await cms.findGlobal({ slug: 'siteSettings', locale: 'zh', depth: 0 })).updatedAt)
    expect(first.seo._base_title).toBe('C')
    const second = await cms.updateGlobal({ slug: 'siteSettings', locale: 'zh', data: form('A', first.seo._base_title) as never }) as unknown as { seo: Answer }
    expect(second.seo._base_title).toBe('A')
  })

  it('keeps the home page in step, drafts and all', async () => {
    const form = (english: string, baseline: unknown) => ({ introduction: '简介', ...sent('introduction', english, baseline) })
    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: { introduction: '简介', _other_introduction: 'A' } as never })
    const first = await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: form('C', 'A') as never }) as unknown as Answer
    expect(first.updatedAt).toBe((await cms.findGlobal({ slug: 'homePage', locale: 'zh', draft: true, depth: 0 })).updatedAt)
    expect(first._base_introduction).toBe('C')
    const second = await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: form('A', first._base_introduction) as never }) as unknown as Answer
    expect(second._base_introduction).toBe('A')
  })
})

describe('an image whose English text was never written', () => {
  const legacy = async (name: string) => cms.create({ collection: 'media', locale: 'zh', data: { alt: '旧替代文字', credit: 'S', copyright: 'S' }, file: await plate(name) })
  const stored = async (id: number | string) => cms.findByID({ collection: 'media', id, locale: 'all', depth: 0 }) as unknown as { alt: Record<string, string | null>; caption?: Record<string, string | null> }

  it('refuses the whole save when an English text is filled in but the required English alternative text is empty', async () => {
    const created = await legacy('legacy-caption.png')
    const attempt = cms.update({
      collection: 'media', id: created.id, locale: 'zh',
      data: { alt: '改过的中文', ...sent('alt', null, null), ...sent('caption', 'English caption', null) } as never,
    })
    await expect(attempt).rejects.toMatchObject({ data: { errors: [{ path: '_other_alt' }] } })
    const saved = await stored(created.id)
    // Nothing was saved: the Chinese text that would have been public is as it was.
    expect(saved.alt.zh).toBe('旧替代文字')
    expect(saved.caption?.en ?? null).toBeNull()
  })

  it('saves it once the English alternative text is filled in as well', async () => {
    const created = await legacy('legacy-both.png')
    await cms.update({
      collection: 'media', id: created.id, locale: 'zh',
      data: { alt: '改过的中文', ...sent('alt', 'English alt', null), ...sent('caption', 'English caption', null) } as never,
    })
    expect(await stored(created.id)).toMatchObject({ alt: { zh: '改过的中文', en: 'English alt' }, caption: { en: 'English caption' } })
  })

  it('still saves a change to the Chinese alone, with no English asked for', async () => {
    const created = await legacy('legacy-zh.png')
    await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '只改中文', ...sent('alt', null, null), ...sent('caption', null, null) } as never })
    expect((await stored(created.id)).alt.zh).toBe('只改中文')
  })
})

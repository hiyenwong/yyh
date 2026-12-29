import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { readdirSync } from 'node:fs'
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

// Once any English text is written, every required English text must be there, and nothing is stored until it is.
describe('an image that is given English text without the required English alternative text', () => {
  const directory = () => String((cms.collections.media.config.upload as { staticDir: string }).staticDir)
  const files = () => { try { return readdirSync(directory()).sort() } catch { return [] } }
  const count = async () => (await cms.count({ collection: 'media' })).totalDocs
  const stored = async (id: number | string) => cms.findByID({ collection: 'media', id, locale: 'all', depth: 0 }) as unknown as { alt: Record<string, string | null>; caption?: Record<string, string | null> }
  const seed = async (name: string) => cms.create({ collection: 'media', locale: 'zh', data: { alt: '旧替代文字', credit: 'S', copyright: 'S' }, file: await plate(name) })
  const refusedAlt = { data: { errors: [{ path: '_other_alt' }] } }

  it('stores nothing when a new image has an English caption but no English alternative text', async () => {
    const [before, filesBefore] = [await count(), files()]
    const attempt = plate('new-caption.png').then((file) => cms.create({
      collection: 'media', locale: 'zh', data: { alt: '新图', credit: 'S', copyright: 'S', ...sent('caption', 'English caption', null) } as never, file,
    }))
    await expect(attempt).rejects.toMatchObject(refusedAlt)
    expect(await count()).toBe(before)
    expect(files()).toEqual(filesBefore)
  })

  it('stores nothing when an update carries only an English caption, and leaves the Chinese as it was', async () => {
    const created = await seed('only-caption.png')
    const filesBefore = files()
    await expect(cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '改过的中文', ...sent('caption', 'English caption', null) } as never })).rejects.toMatchObject(refusedAlt)
    expect((await stored(created.id)).alt.zh).toBe('旧替代文字')
    expect(files()).toEqual(filesBefore)
  })

  it('stores nothing when the English texts come without a baseline, as from a direct request', async () => {
    const created = await seed('no-baseline.png')
    await expect(cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '改过的中文', _other_caption: 'English caption' } as never })).rejects.toMatchObject(refusedAlt)
    expect((await stored(created.id)).alt.zh).toBe('旧替代文字')
  })

  it('uses the English alternative text that is already saved', async () => {
    const created = await seed('has-alt.png')
    await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { _other_alt: 'Saved alt' } as never })
    await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '再改', _other_caption: 'Only caption' } as never })
    expect(await stored(created.id)).toMatchObject({ alt: { zh: '再改', en: 'Saved alt' }, caption: { en: 'Only caption' } })
  })

  it('does not ask for English when only the Chinese is written', async () => {
    const created = await seed('zh-only.png')
    await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '只改中文' } as never })
    expect((await stored(created.id)).alt.zh).toBe('只改中文')
  })

  it('refuses a bulk edit that gives only an English caption to images without English alternative text', async () => {
    const created = await seed('bulk-caption.png')
    await expect(cms.update({ collection: 'media', where: { id: { equals: created.id } }, locale: 'zh', data: { _other_caption: 'Bulk caption', alt: '批量改的中文' } as never })).resolves.toMatchObject({ errors: [{ id: created.id }] })
    expect((await stored(created.id)).alt.zh).toBe('旧替代文字')
  })
})

// Publishing one language of a record with one shared status must leave the other language as it is for visitors.
describe('publishing only one language of a quote or the home page', () => {
  const visitor = { overrideAccess: false as const, depth: 0, fallbackLocale: false as const }
  const quoteText = async (id: number | string, locale: 'zh' | 'en', draft = false) =>
    ((await cms.findByID({ collection: 'quotes', id, locale, draft, ...(draft ? { depth: 0 } : visitor) })) as unknown as { text: string | null }).text
  const homeIntro = async (locale: 'zh' | 'en', draft = false) =>
    ((await cms.findGlobal({ slug: 'homePage', locale, draft, ...(draft ? { depth: 0 } : visitor) })) as unknown as { introduction: string | null }).introduction

  for (const [published, other] of [['zh', 'en'], ['en', 'zh']] as const) {
    const stages = { public: ['公开', 'Public'], fresh: ['新', 'New'], typed: ['输入', 'Typed'] } as const
    const text = (language: 'zh' | 'en', stage: keyof typeof stages) => language === 'zh' ? `${stages[stage][0]}中文` : `${stages[stage][1]} English`
    it(`keeps the public ${other} text of a quote when only ${published} is published, and keeps the new ${other} text as a draft`, async () => {
      const quote = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: text('zh', 'public'), ...sent('text', text('en', 'public'), null), _status: 'published' } as never })
      await cms.update({
        collection: 'quotes', id: quote.id, locale: published, publishSpecificLocale: published,
        data: { text: text(published, 'fresh'), ...sent('text', text(other, 'typed'), text(other, 'public')), _status: 'published' } as never,
      })
      expect(await quoteText(quote.id, other)).toBe(text(other, 'public'))
      expect(await quoteText(quote.id, published)).toBe(text(published, 'fresh'))
      expect(await quoteText(quote.id, other, true)).toBe(text(other, 'typed'))
    })

    it(`keeps the public ${other} introduction of the home page when only ${published} is published`, async () => {
      const before = await homeIntro('en', true)
      await cms.updateGlobal({ slug: 'homePage', locale: 'zh', data: { introduction: text('zh', 'public'), ...sent('introduction', text('en', 'public'), before), _status: 'published' } as never })
      await cms.updateGlobal({
        slug: 'homePage', locale: published, publishSpecificLocale: published,
        data: { introduction: text(published, 'fresh'), ...sent('introduction', text(other, 'typed'), text(other, 'public')), _status: 'published' } as never,
      })
      expect(await homeIntro(other)).toBe(text(other, 'public'))
      expect(await homeIntro(published)).toBe(text(published, 'fresh'))
      expect(await homeIntro(other, true)).toBe(text(other, 'typed'))
    })
  }
})

// English typed and cleared again on a new record is no English at all.
describe('a new record whose English was typed and cleared', () => {
  it('saves a new image with only Chinese', async () => {
    const created = await cms.create({ collection: 'media', locale: 'zh', data: { alt: '只有中文', credit: 'S', copyright: 'S', _other_alt: '', _other_caption: '' } as never, file: await plate('cleared.png') })
    expect(created.id).toBeTruthy()
  })

  it('saves a new taxonomy term with only Chinese', async () => {
    const term = await cms.create({ collection: 'taxonomyTerms', locale: 'zh', data: { kind: 'genre', slug: 'cleared-genre', name: '只有中文', _other_name: '' } as never })
    expect(term.id).toBeTruthy()
  })

  it('still refuses to clear an English required text that is saved', async () => {
    const created = await cms.create({ collection: 'media', locale: 'zh', data: { alt: '甲', _other_alt: 'Saved alt', credit: 'S', copyright: 'S' } as never, file: await plate('clear-saved.png') })
    await expect(cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '乙', _other_alt: '' } as never })).rejects.toMatchObject({ data: { errors: [{ path: '_other_alt' }] } })
  })
})

describe('the error for a refused English text', () => {
  it('names the field as the form does, not by its internal name', async () => {
    const attempt = plate('named-error.png').then((file) => cms.create({
      collection: 'media', locale: 'zh', data: { alt: '只有中文', credit: 'S', copyright: 'S', ...sent('caption', 'English caption', null) } as never, file,
    }))
    await expect(attempt).rejects.toMatchObject({ message: expect.stringContaining('— English') })
    await expect(attempt).rejects.not.toMatchObject({ message: expect.stringContaining('_other_') })
  })
})

// Publishing one language takes the other from the public record as it is now, not from an older published version.
describe('publishing one language of a quote after the record was taken down or changed many times', () => {
  const visitor = { overrideAccess: false as const, depth: 0, fallbackLocale: false as const }
  const publicText = async (id: number | string, locale: 'zh' | 'en') =>
    ((await cms.findByID({ collection: 'quotes', id, locale, ...visitor })) as unknown as { text: string | null }).text ?? null
  const draftText = async (id: number | string, locale: 'zh' | 'en') =>
    ((await cms.findByID({ collection: 'quotes', id, locale, draft: true, depth: 0, fallbackLocale: false })) as unknown as { text: string | null }).text
  const publishAll = (id: number | string, zh: string, en: string, baseline: string) =>
    cms.update({ collection: 'quotes', id, locale: 'zh', data: { text: zh, ...sent('text', en, baseline), _status: 'published' } as never })
  const publishOne = (id: number | string, language: 'zh' | 'en', own: string, other: string, baseline: string) =>
    cms.update({
      collection: 'quotes', id, locale: language, publishSpecificLocale: language,
      data: { text: own, ...sent('text', other, baseline), _status: 'published' } as never,
    })

  for (const [chosen, other] of [['zh', 'en'], ['en', 'zh']] as const) {
    it(`leaves ${other} private after a take-down, when only ${chosen} is published again`, async () => {
      const quote = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Zold', ...sent('text', 'Eold', null), _status: 'published' } as never })
      await publishAll(quote.id, 'Zcur', 'Ecur', 'Eold')
      await cms.update({ collection: 'quotes', id: quote.id, locale: 'zh', data: { _status: 'draft' } })
      const texts = { zh: 'Zcur', en: 'Ecur' }
      await publishOne(quote.id, chosen, texts[chosen], texts[other], texts[other])
      expect(await publicText(quote.id, chosen)).toBe(texts[chosen])
      expect(await publicText(quote.id, other)).toBeNull()
      expect(await draftText(quote.id, other)).toBe(texts[other])
    })
  }

  it('leaves the other language private after a take-down even when the request has no text for it', async () => {
    const quote = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z0', ...sent('text', 'E0', null), _status: 'published' } as never })
    await cms.update({ collection: 'quotes', id: quote.id, locale: 'zh', data: { _status: 'draft' } })
    await cms.update({ collection: 'quotes', id: quote.id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: 'Z1', _status: 'published' } as never })
    expect(await publicText(quote.id, 'zh')).toBe('Z1')
    expect(await publicText(quote.id, 'en')).toBeNull()
  })

  it('keeps the public text of the other language when one language is published while both are public', async () => {
    const quote = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z1', ...sent('text', 'E1', null), _status: 'published' } as never })
    await publishOne(quote.id, 'zh', 'Z2', 'E-draft', 'E1')
    expect(await publicText(quote.id, 'en')).toBe('E1')
    await publishOne(quote.id, 'en', 'E-draft', 'Z2', 'Z2')
    expect(await publicText(quote.id, 'zh')).toBe('Z2')
    expect(await publicText(quote.id, 'en')).toBe('E-draft')
  })

  it('keeps the public text of the other language after more than fifty drafts since the last publication', async () => {
    const quote = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Zpub', ...sent('text', 'Epub', null), _status: 'published' } as never })
    for (let index = 0; index < 55; index += 1) {
      await cms.update({ collection: 'quotes', id: quote.id, locale: 'zh', draft: true, data: { text: `Zdraft ${index}`, ...sent('text', 'Epub', 'Epub') } as never })
    }
    await publishOne(quote.id, 'zh', 'Znew', 'Epub', 'Epub')
    expect(await publicText(quote.id, 'en')).toBe('Epub')
    expect(await publicText(quote.id, 'zh')).toBe('Znew')
  })
})

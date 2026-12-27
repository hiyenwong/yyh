import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'

// An old page of the edit form saves what it was opened with. The Chinese text it did not change must not
// overwrite what someone else saved in the meantime, the way the English one never could.
let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

type Answer = Record<string, unknown>
type Texts = Record<string, Record<'zh' | 'en', unknown>>
const richText = (text: string) => ({
  root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [
    { type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', children: [
      { type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text },
    ] },
  ] },
})
const plate = async (name: string) => sharp({ create: { width: 20, height: 20, channels: 3, background: '#777' } }).png().toBuffer().then((data) => ({ data, mimetype: 'image/png', name, size: data.length }))

// What one text of the form sends: the Chinese text and the Chinese text the page was opened with, then the English pair.
const field = (name: string, zh: unknown, opened: unknown, en: unknown, enOpened: unknown) =>
  ({ [name]: zh, [`_orig_${name}`]: opened, [`_other_${name}`]: en, [`_base_${name}`]: enOpened })

type Subject = {
  label: string
  first: string
  second: string
  start: () => Promise<string | number | undefined>
  // Someone else saves a text in Chinese, with no copy of the form around it.
  elsewhere: (id: string | number | undefined, data: Record<string, unknown>) => Promise<unknown>
  save: (id: string | number | undefined, data: Record<string, unknown>) => Promise<Answer>
  read: (id: string | number | undefined) => Promise<Texts>
}

const draftOnly = { draft: true as const }
const subjects: Subject[] = [
  {
    label: 'an article (a draft)', first: 'title', second: 'summary',
    start: async () => (await cms.create({ collection: 'articles', locale: 'zh', ...draftOnly, data: { slug: `m-${Math.random().toString(36).slice(2)}`, title: '甲', summary: '摘一', _other_title: 'A', _other_summary: 'S' } as never })).id,
    elsewhere: (id, data) => cms.update({ collection: 'articles', id: id as number, locale: 'zh', ...draftOnly, data: data as never }),
    save: (id, data) => cms.update({ collection: 'articles', id: id as number, locale: 'zh', ...draftOnly, data: data as never }) as unknown as Promise<Answer>,
    read: async (id) => (await cms.findByID({ collection: 'articles', id: id as number, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })) as unknown as Texts,
  },
  {
    label: 'an image (saved at once)', first: 'alt', second: 'caption',
    start: async () => (await cms.create({ collection: 'media', locale: 'zh', data: { alt: '甲', caption: '说明', credit: 'S', copyright: 'S', _other_alt: 'A', _other_caption: 'S' } as never, file: await plate(`m-${Math.random().toString(36).slice(2)}.png`) })).id,
    elsewhere: (id, data) => cms.update({ collection: 'media', id: id as number, locale: 'zh', data: data as never }),
    save: (id, data) => cms.update({ collection: 'media', id: id as number, locale: 'zh', data: data as never }) as unknown as Promise<Answer>,
    read: async (id) => (await cms.findByID({ collection: 'media', id: id as number, locale: 'all', fallbackLocale: false, depth: 0 })) as unknown as Texts,
  },
  {
    label: 'the About page (saved at once)', first: 'quote', second: 'collections',
    start: async () => {
      await cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: { quote: '甲', collections: '馆藏', _other_quote: 'A', _other_collections: 'S' } as never })
      return undefined
    },
    elsewhere: (_id, data) => cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: data as never }),
    save: (_id, data) => cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: data as never }) as unknown as Promise<Answer>,
    read: async () => (await cms.findGlobal({ slug: 'aboutPage', locale: 'all', fallbackLocale: false, depth: 0 })) as unknown as Texts,
  },
  {
    label: 'a quote (a draft)', first: 'text', second: 'author',
    start: async () => (await cms.create({ collection: 'quotes', locale: 'zh', ...draftOnly, data: { text: '甲', author: '作者', _other_text: 'A', _other_author: 'S' } as never })).id,
    elsewhere: (id, data) => cms.update({ collection: 'quotes', id: id as number, locale: 'zh', ...draftOnly, data: data as never }),
    save: (id, data) => cms.update({ collection: 'quotes', id: id as number, locale: 'zh', ...draftOnly, data: data as never }) as unknown as Promise<Answer>,
    read: async (id) => (await cms.findByID({ collection: 'quotes', id: id as number, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })) as unknown as Texts,
  },
]

for (const subject of subjects) {
  describe(`${subject.label}, saved from an old page`, () => {
    const { first, second } = subject
    // The page was opened with Chinese 甲 / 摘一 and English A / S. Both languages were first saved by the form above.
    const opened = async () => {
      const id = await subject.start()
      const texts = await subject.read(id)
      return { id, zh1: texts[first].zh, zh2: texts[second].zh, en1: texts[first].en, en2: texts[second].en }
    }

    it('keeps what someone else saved in Chinese when the page changes only the English', async () => {
      const { id, zh1, zh2, en1, en2 } = await opened()
      await subject.elsewhere(id, { [first]: '别人改的' })
      await subject.save(id, { ...field(first, zh1, zh1, 'B', en1), ...field(second, zh2, zh2, en2, en2) })
      expect(await subject.read(id)).toMatchObject({ [first]: { zh: '别人改的', en: 'B' }, [second]: { zh: zh2, en: en2 } })
    })

    it('refuses to save over a Chinese text that someone else changed and the page changed too, and saves nothing', async () => {
      const { id, zh1, zh2, en1, en2 } = await opened()
      await subject.elsewhere(id, { [first]: '别人改的' })
      await expect(subject.save(id, { ...field(first, '我改的', zh1, 'B', en1), ...field(second, zh2, zh2, 'T', en2) }))
        .rejects.toThrow(/Chinese was changed by someone else after you opened this page/)
      expect(await subject.read(id)).toMatchObject({ [first]: { zh: '别人改的', en: en1 }, [second]: { zh: zh2, en: en2 } })
    })

    it('names the field by its label in the refusal, not by its internal name', async () => {
      const { id, zh1, zh2, en1, en2 } = await opened()
      await subject.elsewhere(id, { [first]: '别人改的' })
      const refusal = await subject.save(id, { ...field(first, '我改的', zh1, en1, en1), ...field(second, zh2, zh2, en2, en2) }).catch((error: Error) => error.message)
      expect(refusal).toMatch(/\([A-Z][a-z]+( [A-Za-z]+)*\)/)
      expect(refusal).not.toContain(`(${first})`)
    })

    it('keeps one text someone else changed when the page changes another', async () => {
      const { id, zh1, zh2, en1, en2 } = await opened()
      await subject.elsewhere(id, { [first]: '别人改的' })
      await subject.save(id, { ...field(first, zh1, zh1, en1, en1), ...field(second, '我改的摘要', zh2, en2, en2) })
      expect(await subject.read(id)).toMatchObject({ [first]: { zh: '别人改的', en: en1 }, [second]: { zh: '我改的摘要', en: en2 } })
    })

    it('saves twice from the same page without a false refusal, and the answer carries the new Chinese original', async () => {
      const { id, zh1, zh2, en1, en2 } = await opened()
      const one = await subject.save(id, { ...field(first, '一改', zh1, 'B', en1), ...field(second, zh2, zh2, en2, en2) })
      expect(one[`_orig_${first}`]).toBe('一改')
      const two = await subject.save(id, { ...field(first, '二改', one[`_orig_${first}`], 'C', one[`_base_${first}`]), ...field(second, zh2, one[`_orig_${second}`], en2, one[`_base_${second}`]) })
      expect(two[`_orig_${first}`]).toBe('二改')
      expect(await subject.read(id)).toMatchObject({ [first]: { zh: '二改', en: 'C' }, [second]: { zh: zh2, en: en2 } })
    })

    it('saves a request without the original as before', async () => {
      const { id, zh1 } = await opened()
      await subject.elsewhere(id, { [first]: '别人改的' })
      await subject.save(id, { [first]: '接口改的' })
      expect(await subject.read(id)).toMatchObject({ [first]: { zh: '接口改的' } })
      void zh1
    })
  })
}

describe('a rich text that was not touched', () => {
  it('is not refused, and someone else\'s change to another text stays', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug: `rich-${Math.random().toString(36).slice(2)}`, title: '甲', body: richText('正文'), _other_title: 'A', _other_body: richText('Body') } as never })
    const read = async () => (await cms.findByID({ collection: 'articles', id: created.id, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })) as unknown as Texts
    const before = await read()
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '别人改的' } as never })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: {
      ...field('title', '甲', '甲', 'B', 'A'), ...field('body', before.body.zh, before.body.zh, before.body.en, before.body.en),
    } as never })
    const after = await read()
    expect(after.title).toEqual({ zh: '别人改的', en: 'B' })
    expect(after.body).toEqual(before.body)
  })
})

describe('a quote published from an old page', () => {
  const visitor = { overrideAccess: false as const, depth: 0, fallbackLocale: false as const }
  const publicText = async (id: number | string, locale: 'zh' | 'en') =>
    ((await cms.findByID({ collection: 'quotes', id, locale, ...visitor })) as unknown as { text: string | null }).text ?? null
  const setup = async () => {
    const quote = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z1', _other_text: 'E1', _status: 'published' } as never })
    await cms.update({ collection: 'quotes', id: quote.id, locale: 'zh', draft: true, data: { text: 'Z2' } as never })
    return quote.id
  }

  it('does not make the old Chinese public again with "Publish changes"', async () => {
    const id = await setup()
    await cms.update({ collection: 'quotes', id, locale: 'zh', data: { ...field('text', 'Z1', 'Z1', 'E2', 'E1'), _status: 'published' } as never })
    expect(await publicText(id, 'zh')).toBe('Z2')
    expect(await publicText(id, 'en')).toBe('E2')
  })

  it('does not make the old Chinese public again when only Chinese is published', async () => {
    const id = await setup()
    await cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { ...field('text', 'Z1', 'Z1', 'E2', 'E1'), _status: 'published' } as never })
    expect(await publicText(id, 'zh')).toBe('Z2')
    expect(await publicText(id, 'en')).toBe('E1')
  })
})

// Only the Chinese page is edited: a row that is renamed, moved or removed leaves the other rows' English names alone.
describe('the social links of the site settings, saved from the Chinese page', () => {
  type Row = { id?: string; label?: string; url?: string }
  const labels = async () => ((await cms.findGlobal({ slug: 'siteSettings', locale: 'all', fallbackLocale: false, depth: 0 })) as unknown as { socialLinks?: { id: string; label: Record<string, string>; url: string }[] }).socialLinks ?? []
  const zhPage = async (rows: Row[]) => cms.updateGlobal({ slug: 'siteSettings', locale: 'zh', data: { socialLinks: rows } as never })

  it('keeps the English name of the rows that stay, after a rename, a move and a removal', async () => {
    await zhPage([{ label: '甲', url: 'https://a.example' }, { label: '乙', url: 'https://b.example' }, { label: '丙', url: 'https://c.example' }])
    const rows = await labels()
    for (const [index, name] of ['A', 'B', 'C'].entries()) {
      await cms.updateGlobal({ slug: 'siteSettings', locale: 'en', data: { socialLinks: rows.map((row, at) => ({ id: row.id, label: at === index ? name : (row.label.en ?? undefined), url: row.url })) } as never })
    }
    const [a, b, c] = await labels()
    expect(a.label).toMatchObject({ en: 'A' })

    // Rename the middle row, move the last one first, and the first one is removed.
    await zhPage([{ id: c.id, label: '丙', url: c.url }, { id: b.id, label: '乙改', url: b.url }])
    const after = await labels()
    expect(after.map((row) => [row.id, row.label.zh, row.label.en])).toEqual([[c.id, '丙', 'C'], [b.id, '乙改', 'B']])
  })
})

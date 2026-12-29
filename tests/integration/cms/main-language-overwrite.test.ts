import { manageableKeys } from '../../../src/access/collection-keys'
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

// Publishing makes the saved draft public. A draft saved by someone else since the page was opened is one the page
// has not shown, so it is not published from that page, even when the page did not change that text.
describe('publishing from an old page', () => {
  const visitor = { overrideAccess: false as const, depth: 0, fallbackLocale: false as const }
  const stale = /was changed by someone else after you opened this page/

  const quote = {
    publicText: async (id: number | string, locale: 'zh' | 'en') => ((await cms.findByID({ collection: 'quotes', id, locale, ...visitor })) as unknown as { text: string | null }).text ?? null,
    draft: async (id: number | string, locale: 'zh' | 'en') => ((await cms.findByID({ collection: 'quotes', id, locale, draft: true, depth: 0, fallbackLocale: false })) as unknown as { text: string | null }).text ?? null,
    versions: async (id: number | string) => (await cms.countVersions({ collection: 'quotes', where: { parent: { equals: id } } })).totalDocs,
    // Published as Chinese Z1 and English E1.
    start: async () => (await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z1', _other_text: 'E1', _status: 'published' } as never })).id,
    elsewhere: (id: number | string, locale: 'zh' | 'en', text: string) => cms.update({ collection: 'quotes', id, locale, draft: true, data: { text } as never }),
    publish: (id: number | string, data: Record<string, unknown>, only?: 'zh' | 'en') =>
      cms.update({ collection: 'quotes', id, locale: only ?? 'zh', ...(only && { publishSpecificLocale: only }), data: { ...data, _status: 'published' } as never }),
  }
  const home = {
    publicText: async (locale: 'zh' | 'en') => ((await cms.findGlobal({ slug: 'homePage', locale, ...visitor })) as unknown as { introduction: string | null }).introduction ?? null,
    draft: async (locale: 'zh' | 'en') => ((await cms.findGlobal({ slug: 'homePage', locale, draft: true, depth: 0, fallbackLocale: false })) as unknown as { introduction: string | null }).introduction ?? null,
    versions: async () => (await cms.countGlobalVersions({ global: 'homePage' })).totalDocs,
    start: async () => { await cms.updateGlobal({ slug: 'homePage', locale: 'zh', data: { introduction: 'Z1', _other_introduction: 'E1', _status: 'published' } as never }) },
    elsewhere: (locale: 'zh' | 'en', text: string) => cms.updateGlobal({ slug: 'homePage', locale, draft: true, data: { introduction: text } as never }),
    publish: (data: Record<string, unknown>, only?: 'zh' | 'en') =>
      cms.updateGlobal({ slug: 'homePage', locale: only ?? 'zh', ...(only && { publishSpecificLocale: only }), data: { ...data, _status: 'published' } as never }),
  }

  describe('a quote', () => {
    it('refuses "Publish changes" when someone saved a Chinese draft the page did not show, and changes nothing', async () => {
      const id = await quote.start()
      await quote.elsewhere(id, 'zh', 'Z2')
      const versions = await quote.versions(id)
      await expect(quote.publish(id, field('text', 'Z1', 'Z1', 'E2', 'E1'))).rejects.toThrow(stale)
      expect([await quote.publicText(id, 'zh'), await quote.publicText(id, 'en'), await quote.draft(id, 'zh'), await quote.draft(id, 'en'), await quote.versions(id)]).toEqual(['Z1', 'E1', 'Z2', 'E1', versions])
    })

    it('refuses when only Chinese is published and someone saved a Chinese draft the page did not show', async () => {
      const id = await quote.start()
      await quote.elsewhere(id, 'zh', 'Z2')
      const versions = await quote.versions(id)
      await expect(quote.publish(id, field('text', 'Z1', 'Z1', 'E2', 'E1'), 'zh')).rejects.toThrow(stale)
      expect([await quote.publicText(id, 'zh'), await quote.publicText(id, 'en'), await quote.draft(id, 'zh'), await quote.versions(id)]).toEqual(['Z1', 'E1', 'Z2', versions])
    })

    it('refuses "Publish changes" when the change someone saved is the English draft', async () => {
      const id = await quote.start()
      await quote.elsewhere(id, 'en', 'E2')
      const versions = await quote.versions(id)
      await expect(quote.publish(id, field('text', 'Z1', 'Z1', 'E1', 'E1'))).rejects.toThrow(stale)
      expect([await quote.publicText(id, 'en'), await quote.draft(id, 'en'), await quote.versions(id)]).toEqual(['E1', 'E2', versions])
    })

    it('names both languages in one answer when both were changed', async () => {
      const id = await quote.start()
      await quote.elsewhere(id, 'zh', 'Z2')
      await quote.elsewhere(id, 'en', 'E2')
      const message = await quote.publish(id, field('text', 'Z1', 'Z1', 'E1', 'E1')).catch((error: Error) => error.message)
      expect(message).toMatch(/Chinese was changed/)
      expect(message).toMatch(/English was changed/)
    })

    it('does not stop publishing only Chinese when someone changed the English draft', async () => {
      const id = await quote.start()
      await quote.elsewhere(id, 'en', 'E2')
      await quote.publish(id, field('text', 'Z3', 'Z1', 'E1', 'E1'), 'zh')
      expect([await quote.publicText(id, 'zh'), await quote.publicText(id, 'en'), await quote.draft(id, 'en')]).toEqual(['Z3', 'E1', 'E2'])
    })

    it('publishes twice from the same page without stopping the second time', async () => {
      const id = await quote.start()
      const first = await quote.publish(id, field('text', 'Z2', 'Z1', 'E2', 'E1')) as unknown as Answer
      await quote.publish(id, field('text', 'Z3', first._orig_text, 'E3', first._base_text))
      expect([await quote.publicText(id, 'zh'), await quote.publicText(id, 'en')]).toEqual(['Z3', 'E3'])
      const single = await quote.publish(id, field('text', 'Z4', 'Z3', 'E4', 'E3'), 'zh') as unknown as Answer
      await quote.publish(id, field('text', 'Z5', single._orig_text, 'E5', single._base_text), 'zh')
      expect(await quote.publicText(id, 'zh')).toBe('Z5')
    })
  })

  describe('the home page', () => {
    it('refuses "Publish changes" when someone saved a Chinese draft the page did not show, and changes nothing', async () => {
      await home.start()
      await home.elsewhere('zh', 'Z2')
      const versions = await home.versions()
      await expect(home.publish(field('introduction', 'Z1', 'Z1', 'E2', 'E1'))).rejects.toThrow(stale)
      expect([await home.publicText('zh'), await home.publicText('en'), await home.draft('zh'), await home.versions()]).toEqual(['Z1', 'E1', 'Z2', versions])
    })

    it('refuses when only Chinese is published and someone saved a Chinese draft the page did not show', async () => {
      await home.start()
      await home.elsewhere('zh', 'Z2')
      await expect(home.publish(field('introduction', 'Z1', 'Z1', 'E2', 'E1'), 'zh')).rejects.toThrow(stale)
      expect(await home.publicText('zh')).toBe('Z1')
    })

    it('refuses "Publish changes" when the change someone saved is the English draft, and not when only Chinese is published', async () => {
      await home.start()
      await home.elsewhere('en', 'E2')
      await expect(home.publish(field('introduction', 'Z1', 'Z1', 'E1', 'E1'))).rejects.toThrow(stale)
      await home.publish(field('introduction', 'Z3', 'Z1', 'E1', 'E1'), 'zh')
      expect([await home.publicText('zh'), await home.publicText('en'), await home.draft('en')]).toEqual(['Z3', 'E1', 'E2'])
    })

    it('publishes twice from the same page without stopping the second time', async () => {
      await home.start()
      const first = await home.publish(field('introduction', 'Z2', 'Z1', 'E2', 'E1')) as unknown as Answer
      await home.publish(field('introduction', 'Z3', first._orig_introduction, 'E3', first._base_introduction))
      expect([await home.publicText('zh'), await home.publicText('en')]).toEqual(['Z3', 'E3'])
    })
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

describe('the copies the form needs', () => {
  it('are not repeated for a visitor, nor for a read of every language', async () => {
    const quote = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: 'Z1', _other_text: 'E1', _status: 'published' } as never })
    const visitor = await cms.findByID({ collection: 'quotes', id: quote.id, locale: 'zh', depth: 0, overrideAccess: false }) as unknown as Answer
    expect(visitor.text).toBe('Z1')
    expect(visitor._orig_text ?? null).toBeNull()
    const all = await cms.findByID({ collection: 'quotes', id: quote.id, locale: 'all', depth: 0, user: { id: 1, collection: 'users', role: 'editor', assignedCollections: [...manageableKeys] } as never, overrideAccess: true }) as unknown as Answer
    expect(all._orig_text ?? null).toBeNull()
  })
})

describe('texts that only look different', () => {
  const read = async (id: number | string) => (await cms.findByID({ collection: 'articles', id, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })) as unknown as Texts
  const start = async (extra: Record<string, unknown> = {}) => (await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug: `look-${Math.random().toString(36).slice(2)}`, title: '甲', _other_title: 'A', ...extra } as never })).id
  const emptyBody = { root: { type: 'root', format: '', indent: 0, version: 1, direction: null, children: [{ type: 'paragraph', format: '', indent: 0, version: 1, children: [], direction: null, textFormat: 0, textStyle: '' }] } }

  it('treats an empty body typed into and cleared again as untouched, when someone else wrote the body', async () => {
    const id = await start()
    await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { body: richText('别人的正文') } as never })
    await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { ...field('title', '甲改', '甲', 'A', 'A'), ...field('body', emptyBody, null, null, null) } as never })
    expect(JSON.stringify((await read(id)).body.zh)).toContain('别人的正文')
    expect((await read(id)).title.zh).toBe('甲改')
  })

  it('does not mind the order of the keys of a rich text', async () => {
    const id = await start({ body: richText('正文') })
    const saved = (await read(id)).body.zh as Record<string, unknown>
    const reversed = JSON.parse(JSON.stringify(saved, (_key, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value))
    // The body was changed by the page, nobody else touched it; the original only has its keys in another order.
    await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { ...field('title', '甲改', '甲', 'A', 'A'), ...field('body', richText('我改的正文'), reversed, null, null) } as never })
    expect(JSON.stringify((await read(id)).body.zh)).toContain('我改的正文')
  })

  it('leaves a text alone that the request carries an original for but no text', async () => {
    const id = await start()
    await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { title: '别人改的' } as never })
    await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { _orig_title: '甲', _other_title: 'B', _base_title: 'A' } as never })
    expect((await read(id)).title).toEqual({ zh: '别人改的', en: 'B' })
  })

  it('still counts a text sent as null as cleared', async () => {
    const id = await start()
    await cms.update({ collection: 'articles', id, locale: 'zh', draft: true, data: { title: null, _orig_title: '甲', _other_title: 'A', _base_title: 'A' } as never })
    expect((await read(id)).title.zh ?? null).toBeNull()
  })
})

import { manageableKeys } from '../../../src/access/collection-keys'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
// What the edit form sends for the English text next to each Chinese field.
const other = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`_other_${name}`, value]))
// What the form also sends: the English text as it was when the page opened.
const opened = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`_base_${name}`, value]))
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

// The edit form submits the Chinese text as the document and the English text as "otherLanguage".
const richText = (text: string) => ({
  root: { type: 'root', version: 1, direction: null, format: '' as const, indent: 0, children: [
    { type: 'paragraph', version: 1, direction: null, format: '' as const, indent: 0, textFormat: 0, textStyle: '', children: [
      { type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text },
    ] },
  ] },
})

const draftOf = (id: number | string) => cms.findByID({ collection: 'articles', id, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })
const versionCount = async (id: number | string) =>
  (await cms.countVersions({ collection: 'articles', where: { parent: { equals: id } } })).totalDocs

describe('articles edited in two languages at once', () => {
  it('creates both drafts in one save, keeps Chinese as the original and builds the slug from the English title', async () => {
    const created = await cms.create({
      collection: 'articles', locale: 'zh', draft: true,
      data: { title: '中文标题', summary: '中文摘要', ...other({ title: 'Pair Create Title', summary: 'English summary' }) },
    })
    const saved = await draftOf(created.id) as unknown as Record<string, Record<string, unknown>> & { slug: string; baseLocale: string }
    expect(saved.title).toMatchObject({ zh: '中文标题', en: 'Pair Create Title' })
    expect(saved.summary).toMatchObject({ zh: '中文摘要', en: 'English summary' })
    expect(saved.baseLocale).toBe('zh')
    expect(saved.slug).toBe('pair-create-title')
  })

  it('falls back to a random address only when neither title can make one', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '只有中文', ...other({}) } })
    expect((await draftOf(created.id) as unknown as { slug: string }).slug).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('lets the editor choose English as the original language', async () => {
    const created = await cms.create({
      collection: 'articles', locale: 'zh', draft: true, data: { title: '译文', baseLocale: 'en', ...other({ title: 'Pair Original English' }) },
    })
    expect((await draftOf(created.id) as unknown as { baseLocale: string }).baseLocale).toBe('en')
  })

  it('returns the other language, drafts included, when the document is read for editing', async () => {
    const created = await cms.create({
      collection: 'articles', locale: 'zh', draft: true,
      data: { title: '读取', author: '作者', ...other({ title: 'Pair Read', author: 'Author', body: richText('English body') }) },
    })
    const read = await cms.findByID({ collection: 'articles', id: created.id, locale: 'zh', draft: true, depth: 0, overrideAccess: false, user: await anyUser() })
    expect(read).toMatchObject({ _other_title: 'Pair Read', _other_author: 'Author' })
    expect(JSON.stringify((read as unknown as Record<string, unknown>)._other_body)).toContain('English body')
  })

  it('never exposes the other language to visitors through the editing field', async () => {
    const created = await cms.create({
      collection: 'articles', locale: 'zh', data: { title: '公开', summary: '摘要', body: richText('公开正文'), ...other({ title: 'Pair Private', summary: 'Hidden' }), _status: 'draft' }, draft: true,
    })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', data: { _status: 'published' } })
    const visitor = await cms.findByID({ collection: 'articles', id: created.id, locale: 'zh', overrideAccess: false, depth: 0 })
    expect(JSON.stringify(visitor)).not.toContain('Pair Private')
  })

  it('writes the other language only when it changed, so one save is one version', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '版本', ...other({ title: 'Pair Versions' }) } })
    const before = await versionCount(created.id)
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '版本二', ...other({ title: 'Pair Versions' }) } })
    expect(await versionCount(created.id)).toBe(before + 1)
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '版本二', ...other({ title: 'Pair Versions Two' }) } })
    expect(await draftOf(created.id)).toMatchObject({ title: { zh: '版本二', en: 'Pair Versions Two' } })
  })

  it('answers with the saved other language, so the form is not reset to old text', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '回显', ...other({ title: 'Pair Echo' }) } })
    const result = await cms.update({
      collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '回显', ...other({ title: 'Pair Echo Changed' }) },
    })
    expect(result).toMatchObject({ _other_title: 'Pair Echo Changed' })
  })

  it('publishes one language and leaves the public text of the other, and its newer draft, as they were', async () => {
    const created = await cms.create({
      collection: 'articles', locale: 'zh', draft: true,
      data: { title: '甲', summary: '甲摘要', body: richText('甲正文'), ...other({ title: 'Pair Publish', summary: 'First', body: richText('English body') }) },
    })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', data: { _status: 'published' } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'en', data: { _status: 'published' } })
    await cms.update({
      collection: 'articles', id: created.id, locale: 'zh', draft: true,
      data: { title: '乙', summary: '乙摘要', ...other({ title: 'Pair Publish Two', summary: 'Second' }) },
    })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', data: { _status: 'published' }, publishSpecificLocale: 'zh' })
    const zh = await cms.findByID({ collection: 'articles', id: created.id, locale: 'zh', draft: false, overrideAccess: false, depth: 0 })
    const en = await cms.findByID({ collection: 'articles', id: created.id, locale: 'en', draft: false, overrideAccess: false, depth: 0 })
    expect([zh.title, en.title]).toEqual(['乙', 'Pair Publish'])
    expect(await draftOf(created.id)).toMatchObject({ title: { zh: '乙', en: 'Pair Publish Two' } })
  })

  it('deletes an article that an editor opened, without the other language failing the answer', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '删除', ...other({ title: 'Pair Delete' }) } })
    await expect(cms.delete({ collection: 'articles', id: created.id, user: await anyUser(), overrideAccess: false })).resolves.toBeTruthy()
  })

  it('refuses to publish together with the other language, which could not stay a draft', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '拒绝', summary: '摘要', ...other({ title: 'Pair Refuse' }) } })
    await expect(cms.update({
      collection: 'articles', id: created.id, locale: 'zh', data: { title: '拒绝', _status: 'published', ...other({ title: 'Pair Refuse Two' }) },
    })).rejects.toThrow()
  })

  it('opens and saves an article that has only one language, with no English body or source', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', data: { title: '历史文章', summary: '只有中文摘要', body: richText('中文正文'), slug: 'pair-legacy', _status: 'published' } as never })
    const read = await cms.findByID({ collection: 'articles', id: created.id, locale: 'zh', draft: true, depth: 0, overrideAccess: false, user: await anyUser() })
    expect(read).toMatchObject({ _other_title: null, _other_source: null })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '历史文章', source: '来源', ...other({}) } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { ...other({ title: 'Pair Legacy' }) } })
    expect(await draftOf(created.id)).toMatchObject({ title: { zh: '历史文章', en: 'Pair Legacy' }, source: { zh: '来源' } })
  })

  it('does not let a missing English field block publishing Chinese', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '只发中文', summary: '摘要', body: richText('只发中文正文'), ...other({ title: '' }) } })
    await expect(cms.update({ collection: 'articles', id: created.id, locale: 'zh', data: { _status: 'published' } })).resolves.toBeTruthy()
    await expect(cms.update({ collection: 'articles', id: created.id, locale: 'en', data: { _status: 'published' } })).rejects.toThrow()
  })
})

describe('quotes edited in two languages at once', () => {
  it('accepts a quote written in only one of the two submitted languages', async () => {
    const english = await cms.create({ collection: 'quotes', locale: 'zh', draft: true, data: { text: '', ...other({ text: 'Only English' }) } })
    await expect(cms.update({ collection: 'quotes', id: english.id, locale: 'zh', data: { text: '', ...other({ text: 'Only English' }), _status: 'published' } })).resolves.toBeTruthy()
    expect(await cms.findByID({ collection: 'quotes', id: english.id, locale: 'en', depth: 0 })).toMatchObject({ text: 'Only English' })
  })

  it('still refuses to publish a quote with no text in either language', async () => {
    const empty = await cms.create({ collection: 'quotes', locale: 'zh', draft: true, data: { author: '作者', ...other({ author: 'Author' }) } })
    await expect(cms.update({ collection: 'quotes', id: empty.id, locale: 'zh', data: { text: ' ', ...other({ text: '  ' }), _status: 'published' } })).rejects.toThrow()
  })

  it('answers a new quote with no text at all with a message about the quote, not "not found"', async () => {
    await expect(cms.create({ collection: 'quotes', locale: 'zh', data: { _status: 'published' } as never })).rejects.toMatchObject({ name: 'ValidationError' })
  })

  it('publishes both languages of a quote with one save', async () => {
    const both = await cms.create({ collection: 'quotes', locale: 'zh', data: { text: '中文金句', ...other({ text: 'English quote' }), _status: 'published' } })
    expect(await cms.findByID({ collection: 'quotes', id: both.id, locale: 'en', depth: 0 })).toMatchObject({ text: 'English quote' })
    expect(await cms.findByID({ collection: 'quotes', id: both.id, locale: 'zh', depth: 0 })).toMatchObject({ text: '中文金句' })
  })
})

async function anyUser() {
  const found = await cms.find({ collection: 'users', limit: 1 })
  const user = found.docs[0]
    ?? await cms.create({ collection: 'users', data: { email: 'pair@example.test', password: 'long-enough-password', role: 'editor', assignedCollections: [...manageableKeys] } })
  return { ...user, collection: 'users' as const }
}

describe('the other collections and groups', () => {
  const cases = [
    { collection: 'exhibitions', pair: 'title' as const, zh: { title: '展览', venue: '场馆' }, en: { title: 'Pair Exhibition', venue: 'Venue', curators: 'Curator' } },
    { collection: 'publications', pair: 'title' as const, zh: { title: '出版物', authors: '作者' }, en: { title: 'Pair Publication', authors: 'Authors', publisher: 'Press', bibliography: 'Bibliography' } },
    // HIY-65：生平事件的标题与摘要已退役（不生成并排副本）；并排的正文照旧。
    { collection: 'biographyEvents', pair: 'body' as const, zh: { title: '生平', body: richText('中文正文') }, en: { title: 'Pair Event', summary: 'Summary', body: richText('English body') } },
    { collection: 'artworks', pair: 'title' as const, zh: { title: '作品' }, en: { title: 'Pair Artwork', summary: 'Summary' } },
  ] as const
  it.each(cases)('saves both languages of $collection in one save and shows them again', async ({ collection, pair, zh, en }) => {
    const created = await cms.create({ collection, locale: 'zh', draft: true, data: { ...zh, ...other(en) } as never })
    expect(await cms.findByID({ collection, id: created.id, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })).toMatchObject(
      Object.fromEntries(Object.entries({ ...zh, ...en }).map(([name]) => [name, expect.objectContaining({ ...(name in zh && { zh: zh[name as keyof typeof zh] }), ...(name in en && { en: en[name as keyof typeof en] }) })])),
    )
    const read = await cms.findByID({ collection, id: created.id, locale: 'zh', draft: true, depth: 0, overrideAccess: false, user: await anyUser() })
    expect(read).toMatchObject(pair === 'body'
      ? { _other_body: richText('English body') }
      : { _other_title: en.title })
  })

  it('pairs the search engine text inside its group', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '搜索', seo: { title: '搜索中文', _other_title: 'Search English' } } as never })
    expect(await cms.findByID({ collection: 'articles', id: created.id, locale: 'all', fallbackLocale: false, draft: true, depth: 0 })).toMatchObject({ seo: { title: { zh: '搜索中文', en: 'Search English' } } })
    const read = await cms.findByID({ collection: 'articles', id: created.id, locale: 'zh', draft: true, depth: 0, overrideAccess: false, user: await anyUser() })
    expect(read.seo).toMatchObject({ title: '搜索中文', _other_title: 'Search English' })
  })
})

describe('pages without drafts, where a save is public at once', () => {
  it('saves the Chinese and English alternative text of an image together', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#777' } }).png().toBuffer()
    const created = await cms.create({
      collection: 'media', locale: 'zh', data: { alt: '中文替代文字', credit: 'Studio', copyright: 'Studio', ...other({ alt: 'English alternative text', caption: 'English caption' }) } as never,
      file: { data: png, mimetype: 'image/png', name: 'pair.png', size: png.length },
    })
    expect(await cms.findByID({ collection: 'media', id: created.id, locale: 'all', depth: 0 })).toMatchObject({
      alt: { zh: '中文替代文字', en: 'English alternative text' }, caption: { en: 'English caption' },
    })
    // A record with no English text still opens and saves.
    await cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { credit: 'Other credit', ...other({ caption: '' }) } as never })
    expect(await cms.findByID({ collection: 'media', id: created.id, locale: 'en', depth: 0 })).toMatchObject({ credit: 'Other credit' })
  })

  it('names the English field when the English text cannot be saved, and keeps nothing', async () => {
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#777' } }).png().toBuffer()
    const created = await cms.create({
      collection: 'media', locale: 'zh', data: { alt: '甲', credit: 'Studio', copyright: 'Studio', ...other({ alt: 'Alt' }) } as never,
      file: { data: png, mimetype: 'image/png', name: 'pair-2.png', size: png.length },
    })
    const attempt = cms.update({ collection: 'media', id: created.id, locale: 'zh', data: { alt: '乙', ...other({ alt: '' }) } as never })
    await expect(attempt).rejects.toMatchObject({ data: { errors: [{ path: '_other_alt' }] } })
    expect(await cms.findByID({ collection: 'media', id: created.id, locale: 'zh', depth: 0 })).toMatchObject({ alt: '甲' })
  })

  it('saves both names of a taxonomy term', async () => {
    const term = await cms.create({ collection: 'taxonomyTerms', locale: 'zh', data: { kind: 'genre', slug: 'pair-genre', name: '题材', ...other({ name: 'Genre' }) } as never })
    expect(await cms.findByID({ collection: 'taxonomyTerms', id: term.id, locale: 'all', depth: 0 })).toMatchObject({ name: { zh: '题材', en: 'Genre' } })
  })

  it('saves both languages of the About page and of the home introduction, public at once or by draft', async () => {
    await cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: { title: '简介', quote: '语录', ...other({ title: 'About', quote: 'Quote', biography: richText('English biography') }) } as never })
    expect(await cms.findGlobal({ slug: 'aboutPage', locale: 'all', depth: 0 })).toMatchObject({ title: { zh: '简介', en: 'About' }, quote: { en: 'Quote' } })

    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: { introduction: '中文简介', ...other({ introduction: 'English introduction' }) } as never })
    const draft = await cms.findGlobal({ slug: 'homePage', locale: 'all', draft: true, depth: 0 })
    expect(draft.introduction).toMatchObject({ zh: '中文简介', en: 'English introduction' })
    expect((await cms.findGlobal({ slug: 'homePage', locale: 'en', draft: false, depth: 0 })).introduction ?? null).toBeNull()
    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', data: { introduction: '中文简介', _status: 'published', ...other({ introduction: 'English introduction' }) } as never })
    expect((await cms.findGlobal({ slug: 'homePage', locale: 'en', draft: false, depth: 0 })).introduction).toBe('English introduction')
  })
})

describe('two editors at once, and records that have no English yet', () => {
  const english = async (id: number | string) => ((await draftOf(id)) as unknown as { title: Record<string, string> }).title.en

  it('does not write the English text back when only the Chinese changed', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug: 'two-editors-1', title: '甲', ...other({ title: 'A' }) } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'en', draft: true, data: { title: 'B' } })
    // The form was opened while the English was A and still carries it.
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '乙', ...other({ title: 'A' }), ...opened({ title: 'A' }) } as never })
    expect(await english(created.id)).toBe('B')
    expect((await draftOf(created.id) as unknown as { title: Record<string, string> }).title.zh).toBe('乙')
  })

  it('refuses to overwrite English that someone else changed, and keeps nothing of the save', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug: 'two-editors-2', title: '甲', ...other({ title: 'A' }) } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'en', draft: true, data: { title: 'B' } })
    const attempt = cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '乙', ...other({ title: 'C' }), ...opened({ title: 'A' }) } as never })
    await expect(attempt).rejects.toMatchObject({ status: 409, message: expect.stringContaining('someone else') })
    expect(await english(created.id)).toBe('B')
    expect((await draftOf(created.id) as unknown as { title: Record<string, string> }).title.zh).toBe('甲')
  })

  it('saves an English change when the English is still as the page found it', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug: 'two-editors-3', title: '甲', ...other({ title: 'A' }) } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '甲', ...other({ title: 'C' }), ...opened({ title: 'A' }) } as never })
    expect(await english(created.id)).toBe('C')
  })

  it('answers with the English that is saved, not the stale copy the form sent', async () => {
    const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { slug: 'two-editors-4', title: '甲', ...other({ title: 'A' }) } })
    await cms.update({ collection: 'articles', id: created.id, locale: 'en', draft: true, data: { title: 'B' } })
    const answer = await cms.update({ collection: 'articles', id: created.id, locale: 'zh', draft: true, data: { title: '乙', ...other({ title: 'A' }), ...opened({ title: 'A' }) } as never })
    expect((answer as unknown as Record<string, unknown>)._other_title).toBe('B')
  })

  const plate = async (name: string) => sharp({ create: { width: 20, height: 20, channels: 3, background: '#555' } }).png().toBuffer().then((data) => ({ data, mimetype: 'image/png', name, size: data.length }))

  it('saves an image that has no English text when only the Chinese credit changes', async () => {
    const created = await cms.create({ collection: 'media', locale: 'zh', data: { alt: '旧图', credit: 'Old', copyright: 'Old' }, file: await plate('old-media.png') })
    const answer = await cms.update({
      collection: 'media', id: created.id, locale: 'zh',
      data: { credit: '新署名', ...other({ alt: null, caption: null }), ...opened({ alt: null, caption: null }) } as never,
    })
    expect(answer.credit).toBe('新署名')
    const saved = await cms.findByID({ collection: 'media', id: created.id, locale: 'all', depth: 0 }) as unknown as { alt: Record<string, string | null> }
    expect(saved.alt.en ?? null).toBeNull()
  })

  it('saves a new image with only Chinese when the English text was left empty, and asks for it once any English is written', async () => {
    const created = await cms.create({ collection: 'media', locale: 'zh', data: { alt: '新图', credit: 'X', copyright: 'X', ...other({ alt: '' }) } as never, file: await plate('new-media.png') })
    expect(created.id).toBeTruthy()
    const attempt = cms.create({ collection: 'media', locale: 'zh', data: { alt: '新图二', credit: 'X', copyright: 'X', ...other({ alt: '', caption: 'English caption' }) } as never, file: await plate('new-media-two.png') })
    await expect(attempt).rejects.toMatchObject({ data: { errors: [{ path: '_other_alt' }] } })
  })

  it('saves a taxonomy term that has no English name when only the Chinese changes', async () => {
    const term = await cms.create({ collection: 'taxonomyTerms', locale: 'zh', data: { kind: 'genre', slug: 'pair-old-genre', name: '旧题材' } })
    const answer = await cms.update({ collection: 'taxonomyTerms', id: term.id, locale: 'zh', data: { name: '新题材', ...other({ name: null }), ...opened({ name: null }) } as never })
    expect(answer.name).toBe('新题材')
    const saved = await cms.findByID({ collection: 'taxonomyTerms', id: term.id, locale: 'all', depth: 0 }) as unknown as { name: Record<string, string | null> }
    expect(saved.name.en ?? null).toBeNull()
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'

// The social links of the site settings, edited on the Chinese page with the English copies next
// to each row. Saving must keep every row's Chinese name, English name and shared url together,
// whatever the editor does with the rows.
let cms: Payload
beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
})
afterAll(async () => { await cms?.destroy() })

type Row = { id?: number | string; label: string; url: string; _other_label?: string; _base_label?: string; _orig_label?: string; _sbase_url?: string }
type SavedRow = { id: string; label: { en?: string | null; zh?: string | null }; url: string }
type Answer = { socialLinks?: Row[] }

const TEMP = '65a1b2c3d4e5f60718293a4b'
// What the Chinese page sends for one row: its texts and the copies of what the page opened with.
const row = (id: number | string | undefined, zh: string, en: string | undefined, openedZh: string, openedEn: string | undefined, url = 'https://x.example', openedUrl = url): Row => ({
  ...(id !== undefined ? { id } : {}),
  label: zh,
  _other_label: en,
  _orig_label: openedZh,
  _base_label: openedEn,
  url,
  _sbase_url: openedUrl,
})
// The real form has no _sbase_url input, so url travels bare; the copies otherwise match what the
// form sends back after any save.
const formRow = (id: number | string | undefined, zh: string, en: string | undefined, openedZh: string, openedEn: string | undefined, url: string): Row => ({
  ...(id !== undefined ? { id } : {}),
  label: zh,
  _other_label: en,
  _orig_label: openedZh,
  _base_label: openedEn,
  url,
})
const save = (rows: Row[]) => cms.updateGlobal({ slug: 'siteSettings', locale: 'zh', data: { socialLinks: rows } as never }) as Promise<Answer>
const saved = async () => ((await cms.findGlobal({ slug: 'siteSettings', locale: 'all', fallbackLocale: false, depth: 0 })) as unknown as { socialLinks?: SavedRow[] }).socialLinks ?? []
const view = (rows: SavedRow[]) => rows.map((entry) => [entry.id, entry.label.zh ?? null, entry.label.en ?? null, entry.url])
// Every test starts from these two rows, saved exactly as the form would save them.
const seedRows = () => [row(undefined, '官方微博', 'Official Weibo', '', undefined, 'https://weibo.example'), row(undefined, '档案', 'Archive', '', undefined, 'https://archive.example')]
const seed = async () => { await save(seedRows()); return saved() }
// What a page that opened with these rows sends back when it changes nothing.
const echo = (rows: SavedRow[]) => rows.map((entry) => row(entry.id, entry.label.zh ?? '', entry.label.en ?? undefined, entry.label.zh ?? '', entry.label.en ?? undefined, entry.url))

describe('the social links saved from the Chinese page', () => {
  it('creates rows with both names and answers with the copies each row needs next', async () => {
    const answer = await save(seedRows())
    const stored = await saved()
    expect(view(stored)).toEqual([
      [stored[0].id, '官方微博', 'Official Weibo', 'https://weibo.example'],
      [stored[1].id, '档案', 'Archive', 'https://archive.example'],
    ])
    // The answer is what the form feeds its next save: English as the copy and as the baseline,
    // the Chinese as the original, the shared url as its baseline.
    expect(answer.socialLinks?.[0]).toMatchObject({ _other_label: 'Official Weibo', _base_label: 'Official Weibo', _orig_label: '官方微博', _sbase_url: 'https://weibo.example' })
  })

  it('renames, moves and removes in one save without mixing the rows', async () => {
    const [weibo, archive] = await seed()
    // The archive row moves first and is renamed; the weibo row is removed.
    await save([row(archive.id, '档案新', 'Archive', '档案', 'Archive', 'https://archive.example')])
    const after = await saved()
    expect(view(after)).toEqual([[archive.id, '档案新', 'Archive', 'https://archive.example']])
    expect(after.find((entry) => entry.id === weibo.id)).toBeUndefined()
  })

  it('adds a row: the English of the new row lands on the row the save created', async () => {
    const before = await seed()
    const answer = await save([...echo(before), row(TEMP, '新链接', 'New Link', '', undefined, 'https://new.example')])
    const after = await saved()
    const added = after.find((entry) => entry.url === 'https://new.example')
    expect(added).toBeDefined()
    expect(added!.label).toEqual({ zh: '新链接', en: 'New Link' })
    expect(after).toHaveLength(before.length + 1)
    expect(answer.socialLinks?.at(-1)).toMatchObject({ _other_label: 'New Link', _base_label: 'New Link', _orig_label: '新链接' })
  })

  it('duplicates a row: both names of the copy are saved on its own new row', async () => {
    const before = await seed()
    const source = before[0]
    await save([...echo(before), row(TEMP, source.label.zh ?? '', source.label.en ?? undefined, source.label.zh ?? '', source.label.en ?? undefined, source.url)])
    const after = await saved()
    const copies = after.filter((entry) => entry.url === source.url)
    expect(copies).toHaveLength(2)
    for (const copy of copies) expect(copy.label).toEqual({ zh: source.label.zh, en: source.label.en })
  })

  it('reorders by drag: the names and urls of every row move together', async () => {
    const [weibo, archive] = await seed()
    await save([row(archive.id, '档案', 'Archive', '档案', 'Archive', 'https://archive.example'), row(weibo.id, '官方微博', 'Official Weibo', '官方微博', 'Official Weibo', 'https://weibo.example')])
    expect(view(await saved())).toEqual([
      [archive.id, '档案', 'Archive', 'https://archive.example'],
      [weibo.id, '官方微博', 'Official Weibo', 'https://weibo.example'],
    ])
  })

  it('keeps the saved English of a row the page did not touch, even after another client changed it', async () => {
    const [first, ...rest] = await seed()
    // Another client changes the first row's English (a plain single-language save, not a pair save).
    await cms.updateGlobal({ slug: 'siteSettings', locale: 'en', data: { socialLinks: [{ id: first.id, label: 'Elsewhere' }] } as never })
    const stalePageRow = row(first.id, first.label.zh ?? '', 'Old', first.label.zh ?? '', 'Old', first.url)
    const answer = await save([stalePageRow, ...echo(rest)])
    const after = await saved()
    // The untouched row keeps what the other client wrote; the stale copy did not come back.
    expect(after.find((entry) => entry.id === first.id)?.label.en).toBe('Elsewhere')
    expect(answer.socialLinks?.[0]).toMatchObject({ _other_label: 'Elsewhere', _base_label: 'Elsewhere' })
  })

  it('refuses a Chinese rename the page and someone else both made, and changes nothing', async () => {
    const [target, ...rest] = await seed()
    await cms.updateGlobal({ slug: 'siteSettings', locale: 'zh', data: { socialLinks: [row(target.id, '别人改的', target.label.en ?? undefined, target.label.zh ?? '', target.label.en ?? undefined, target.url), ...echo(rest)] } as never })
    await expect(save([row(target.id, '我改的', target.label.en ?? undefined, target.label.zh ?? '', target.label.en ?? undefined, target.url), ...echo(rest)])).rejects.toMatchObject({ status: 409 })
    expect((await saved()).find((entry) => entry.id === target.id)?.label.zh).toBe('别人改的')
  })

  it('refuses when the page and someone else both changed one row’s url', async () => {
    const [target, ...rest] = await seed()
    await cms.updateGlobal({ slug: 'siteSettings', locale: 'zh', data: { socialLinks: [row(target.id, target.label.zh ?? '', target.label.en ?? undefined, target.label.zh ?? '', target.label.en ?? undefined, 'https://elsewhere.example', target.url), ...echo(rest)] } as never })
    await expect(save([row(target.id, target.label.zh ?? '', target.label.en ?? undefined, target.label.zh ?? '', target.label.en ?? undefined, 'https://mine.example', target.url), ...echo(rest)])).rejects.toMatchObject({ status: 409 })
    expect((await saved()).find((entry) => entry.id === target.id)?.url).toBe('https://elsewhere.example')
  })

  it('saves a Chinese-only row: the missing English is allowed, it is a reminder and not a block', async () => {
    const answer = await save([row(undefined, '只有中文', '', '', undefined, 'https://zh-only.example')])
    const after = await saved()
    expect(after[0].label.zh).toBe('只有中文')
    expect(after[0].label.en ?? '').toBe('')
    expect(answer.socialLinks?.[0]).toMatchObject({ _other_label: null, _orig_label: '只有中文' })
  })

  it('saves twice in a row from the same page using the copies the answer carried', async () => {
    const first = await save([row(undefined, '一', 'One', '', undefined, 'https://one.example')])
    const opened = first.socialLinks![0]
    const second = await save([row(opened.id as string, '一改', 'One', opened._orig_label!, opened._base_label, 'https://one.example', opened._sbase_url)])
    expect(second.socialLinks?.[0]).toMatchObject({ _other_label: 'One', _base_label: 'One', _orig_label: '一改' })
    expect((await saved())[0].label).toEqual({ zh: '一改', en: 'One' })
  })

  it('P1: editing only the English label with the real form payload (no _sbase_url) keeps the url', async () => {
    // The form row carries url bare. The other-language write must carry it too, so a save that
    // touches only the English copy can never drop the shared url, whatever the adapter does with
    // unspecified columns.
    const created = await save([formRow(undefined, '微博', 'Weibo', '', undefined, 'https://weibo.example')])
    const opened = created.socialLinks![0]
    const edited = await save([formRow(opened.id as string, '微博', 'Weibo Official', opened._orig_label!, opened._base_label!, 'https://weibo.example')])
    expect(edited.socialLinks?.[0]).toMatchObject({ _other_label: 'Weibo Official', _base_label: 'Weibo Official' })
    const after = await saved()
    expect(after[0].label).toEqual({ zh: '微博', en: 'Weibo Official' })
    expect(after[0].url).toBe('https://weibo.example')
  })

  it('P2: after duplicating a row, editing only its English label saves without a 409 and keeps the pairing', async () => {
    await save([formRow(undefined, '微博', 'Weibo', '', undefined, 'https://weibo.example')])
    const source = (await saved())[0]
    const duplicateSave = await save([
      formRow(source.id, '微博', 'Weibo', source.label.zh ?? '', source.label.en ?? undefined, source.url),
      formRow('65b1c2d3e4f5061728394a5b6', '微博', 'Weibo', source.label.zh ?? '', source.label.en ?? undefined, source.url),
    ])
    expect(duplicateSave.socialLinks).toHaveLength(2)
    const copy = (await saved())[1]
    // Only the English copy of the duplicated row changes.
    const edited = await save([
      formRow(source.id, '微博', 'Weibo', source.label.zh ?? '', source.label.en ?? undefined, source.url),
      formRow(copy.id, '微博', 'Weibo Copy', copy.label.zh ?? '', copy.label.en ?? undefined, copy.url),
    ])
    expect(edited.socialLinks?.[1]).toMatchObject({ _other_label: 'Weibo Copy', _base_label: 'Weibo Copy' })
    const after = await saved()
    expect(after.map((entry) => [entry.label.zh, entry.label.en, entry.url])).toEqual([
      ['微博', 'Weibo', 'https://weibo.example'],
      ['微博', 'Weibo Copy', 'https://weibo.example'],
    ])
  })

  it('still refuses when the saved English differs from the baseline and the page’s own text', async () => {
    // The with-baseline counterpart of the case above: someone else saved the English after the
    // page opened, and the page changed it too — a real row conflict, refused like the scalar texts.
    await save([formRow(undefined, '微博', 'Weibo', '', undefined, 'https://weibo.example')])
    const opened = (await saved())[0]
    await cms.updateGlobal({ slug: 'siteSettings', locale: 'en', data: { socialLinks: [{ id: opened.id, label: 'Elsewhere' }] } as never })
    await expect(save([{ id: opened.id, label: '微博', _other_label: 'Mine', _base_label: 'Weibo', _orig_label: '微博', url: opened.url } as Row])).rejects.toMatchObject({ status: 409 })
    expect((await saved())[0].label.en).toBe('Elsewhere')
  })

  it('an API update that sends the English copy without its baseline does not 409', async () => {
    // Not every writer is the form: a script that sends only _other_label carries no baseline,
    // and the row-conflict check must leave it alone, the way the scalar texts do.
    await save([formRow(undefined, '微博', 'Weibo', '', undefined, 'https://weibo.example')])
    const opened = (await saved())[0]
    const answer = await save([{ id: opened.id, label: '微博', _other_label: 'Weibo From Script', url: opened.url } as Row])
    expect(answer.socialLinks?.[0]).toMatchObject({ _other_label: 'Weibo From Script' })
    const after = await saved()
    expect(after[0].label.en).toBe('Weibo From Script')
    expect(after[0].url).toBe('https://weibo.example')
  })

  it('P2 (QA sequence): duplicating a saved row and renaming the copy English in the same save keeps the copy', async () => {
    await save([formRow(undefined, '微博', 'Weibo', '', undefined, 'https://weibo.example')])
    const source = (await saved())[0]
    // One save: the source row echoed back, plus the duplicate — created and renamed before its
    // first save. This is the sequence that used to 409 and drop the copy.
    const answer = await save([
      formRow(source.id, '微博', 'Weibo', source.label.zh ?? '', source.label.en ?? undefined, source.url),
      formRow('65b1c2d3e4f5061728394a5b6', '微博', 'Weibo Copy', source.label.zh ?? '', source.label.en ?? undefined, source.url),
    ])
    expect(answer.socialLinks).toHaveLength(2)
    const after = await saved()
    expect(after.map((entry) => [entry.label.zh, entry.label.en, entry.url])).toEqual([
      ['微博', 'Weibo', 'https://weibo.example'],
      ['微博', 'Weibo Copy', 'https://weibo.example'],
    ])
  })
})

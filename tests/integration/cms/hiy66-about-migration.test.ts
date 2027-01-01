import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getArchive } from '../../../src/lib/content/archive'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('hiy66_about_sections'))
const migrationName = migrations[position]?.name ?? ''

const LEGACY_EN = 'A sorrowful soul’s longing for beauty, this is my painting. — Yu Youhan'
const LEGACY_ZH = '一个忧伤的灵魂对美的向往，这就是我的绘画。——余友涵'
const TEXT_EN = 'A sorrowful soul’s longing for beauty, this is my painting.'
const TEXT_ZH = '一个忧伤的灵魂对美的向往，这就是我的绘画。'
const POLLUTED_ZH = '__menu_probe_1798636195163'

describe('HIY-66 SQLite migration: quote attribution split and photo split', () => {
  let cms: Payload

  const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
  const rows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]
  const upArgs = () => ({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} }) as never

  const tableColumns = async (table: string): Promise<string[]> => {
    const info = await rows(`PRAGMA table_info("${table}")`)
    return info.map((column) => String(column.name))
  }

  const linkageRows = () => rows(`SELECT COUNT(*) AS total FROM payload_kv WHERE key = 'hiy66:about-quote'`)
  // Test setup only: put the database back to "the about page quote was never linked".
  const unlinkQuote = async () => {
    await run(`DELETE FROM about_page_rels WHERE path = 'quotes'`)
    await run(`DELETE FROM payload_kv WHERE key = 'hiy66:about-quote'`)
  }

  beforeAll(async () => {
    cms = await getPayloadClient()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('links the 23rd migration snapshot prevId to the 22nd migration (current main chain tail)', () => {
    expect(position).toBeGreaterThanOrEqual(1)
    expect(migrations[position - 1]?.name).toBe('20270101_084858_publication_gallery_body_merge')

    const prev = JSON.parse(readFileSync(resolve('src/migrations/20270101_084858_publication_gallery_body_merge.json'), 'utf8')) as { id: string; prevId: string }
    const next = JSON.parse(readFileSync(resolve(`src/migrations/${migrationName}.json`), 'utf8')) as { id: string; prevId: string }
    // 第 22 号（publication_gallery_body_merge，HIY-64 #49 已合入 main）是链尾。
    expect(prev.id).toBe('17c48b18-1852-4996-b7cd-3d7f7615df00')
    expect(prev.prevId).toBe('2bbf64da-bff6-4372-bf2e-a2e71ec9fa55')
    expect(next.prevId).toBe(prev.id)
    expect(next.id).toBe('e9a20850-4cda-4e34-b636-d2c3fb472aa4')
  })

  it('splits the quote attribution, never touches quotes id=1, splits photos, and is idempotent', async () => {
    await cms.db.migrate({ migrations: migrations.slice(0, position) })

    // Seed a pre-HIY66 about page: legacy quote with attribution, four photos (two are collection images).
    const stamp = '2027-01-01T00:00:00.000Z'
    await run(`INSERT INTO about_page (id, created_at, updated_at) VALUES (1, '${stamp}', '${stamp}')`)
    await run(`INSERT INTO about_page_locales (quote, collections, _locale, _parent_id) VALUES
      ('${LEGACY_EN}', 'Legacy collection text', 'en', 1),
      ('${LEGACY_ZH}', '旧馆藏文字', 'zh', 1)`)
    await run(`INSERT INTO media (id, filename, url, width, height, created_at, updated_at) VALUES
      (1, 'modao-local-portrait-archive.webp', '/api/media/file/modao-local-portrait-archive.webp', 1200, 834, '${stamp}', '${stamp}'),
      (2, 'modao-local-collection-study.webp', '/api/media/file/modao-local-collection-study.webp', 785, 1200, '${stamp}', '${stamp}'),
      (3, 'other-archive.webp', '/api/media/file/other-archive.webp', 800, 600, '${stamp}', '${stamp}'),
      (4, 'plain-snapshot.webp', '/api/media/file/plain-snapshot.webp', 800, 600, '${stamp}', '${stamp}')`)
    await run(`INSERT INTO media_locales (alt, _locale, _parent_id) VALUES
      ('Portrait archive', 'en', 1), ('肖像档案', 'zh', 1),
      ('Collection study', 'en', 2), ('收藏习作', 'zh', 2),
      ('collection', 'en', 3), ('藏品', 'zh', 3),
      ('Snapshot', 'en', 4), ('快照', 'zh', 4)`)
    await run(`INSERT INTO about_page_rels ("order", parent_id, path, media_id) VALUES
      (0, 1, 'photos', 1), (1, 1, 'photos', 2), (2, 1, 'photos', 3), (3, 1, 'photos', 4)`)
    // quotes id=1: en matches the normalized text (would tempt a reuse) but zh is polluted; id=2 is unrelated.
    await run(`INSERT INTO quotes (id, created_at, updated_at, _status) VALUES
      (1, '${stamp}', '${stamp}', 'published'), (2, '${stamp}', '${stamp}', 'published')`)
    await run(`INSERT INTO quotes_locales (text, author, _locale, _parent_id) VALUES
      ('${TEXT_EN}', NULL, 'en', 1), ('${POLLUTED_ZH}', NULL, 'zh', 1),
      ('Unrelated quote', 'Someone', 'en', 2), ('无关金句', '某人', 'zh', 2)`)

    await cms.db.migrate()
    expect(await tableColumns('about_page_rels')).toContain('quotes_id')

    // The polluted quotes id=1 was not reused, modified, or deleted: a new published quote was created instead.
    expect(await rows(`SELECT text, author FROM quotes_locales WHERE _parent_id = 1 ORDER BY _locale`)).toEqual([
      { text: TEXT_EN, author: null },
      { text: POLLUTED_ZH, author: null },
    ])
    const created = await rows(`SELECT q.id, q._status FROM quotes q WHERE q.id NOT IN (1, 2)`)
    expect(created).toHaveLength(1)
    const createdId = Number(created[0].id)
    expect(created[0]._status).toBe('published')
    expect(await rows(`SELECT text, author, _locale FROM quotes_locales WHERE _parent_id = ${createdId} ORDER BY _locale`)).toEqual([
      { text: TEXT_EN, author: 'Yu Youhan', _locale: 'en' },
      { text: TEXT_ZH, author: '余友涵', _locale: 'zh' },
    ])

    // The about page links the new quote first and the retired quote field is cleared.
    expect(await rows(`SELECT path, quotes_id, "order" FROM about_page_rels WHERE path = 'quotes'`)).toEqual([
      { path: 'quotes', quotes_id: createdId, order: 0 },
    ])
    expect(await rows(`SELECT quote FROM about_page_locales WHERE _parent_id = 1 ORDER BY _locale`)).toEqual([{ quote: null }, { quote: null }])

    // Photo split: filename collection-study (2) and alt 'collection' (3) move; 1 and 4 stay.
    expect((await rows(`SELECT media_id FROM about_page_rels WHERE path = 'photos' ORDER BY "order"`)).map(({ media_id }) => media_id)).toEqual([1, 4])
    expect((await rows(`SELECT media_id FROM about_page_rels WHERE path = 'collectionPhotos' ORDER BY "order"`)).map(({ media_id }) => media_id)).toEqual([2, 3])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // The archive exposes the new shape in both languages.
    await expect(getArchive('en')).resolves.toMatchObject({
      aboutQuotes: [{ key: String(createdId), text: TEXT_EN, author: 'Yu Youhan' }],
      collections: 'Legacy collection text',
    })
    await expect(getArchive('zh')).resolves.toMatchObject({
      aboutQuotes: [{ key: String(createdId), text: TEXT_ZH, author: '余友涵' }],
      collections: '旧馆藏文字',
    })
    expect((await getArchive('en')).aboutPhotos).toHaveLength(2)
    expect((await getArchive('en')).collectionPhotos).toHaveLength(2)

    // Idempotency: a direct second up() creates no quote and no duplicate collection rels.
    await migrations[position].up(upArgs())
    expect(await rows(`SELECT q.id FROM quotes q WHERE q.id NOT IN (1, 2)`)).toHaveLength(1)
    expect(await rows(`SELECT COUNT(*) AS total FROM about_page_rels WHERE path = 'collectionPhotos'`)).toEqual([{ total: 2 }])
    expect(await rows(`SELECT COUNT(*) AS total FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ total: 1 }])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // down() protection: an edited reference list, a refilled quote, or a swapped collection photo all refuse.
    await run(`INSERT INTO about_page_rels ("order", parent_id, path, quotes_id, media_id) VALUES (1, 1, 'quotes', 2, NULL)`)
    await expect(migrations[position].down(upArgs())).rejects.toThrow(/about_page\.quotes was edited/)
    await run(`DELETE FROM about_page_rels WHERE path = 'quotes' AND quotes_id = 2`)
    await run(`UPDATE about_page_locales SET quote = '${TEXT_EN}' WHERE _parent_id = 1 AND _locale = 'en'`)
    await expect(migrations[position].down(upArgs())).rejects.toThrow(/retired quote field was refilled/)
    await run(`UPDATE about_page_locales SET quote = NULL WHERE _parent_id = 1`)
    await run(`INSERT INTO about_page_rels ("order", parent_id, path, media_id) VALUES (0, 1, 'collectionPhotos', 4)`)
    await expect(migrations[position].down(upArgs())).rejects.toThrow(/does not match the collection-study filename or alt rule/)
    await run(`DELETE FROM about_page_rels WHERE path = 'collectionPhotos' AND media_id = 4`)

    // A clean down() restores the legacy quote text and merges collection photos back into photos.
    await migrations[position].down(upArgs())
    expect(await rows(`SELECT quote, _locale FROM about_page_locales WHERE _parent_id = 1 ORDER BY _locale`)).toEqual([
      { quote: LEGACY_EN, _locale: 'en' },
      { quote: LEGACY_ZH, _locale: 'zh' },
    ])
    expect(await rows(`SELECT path FROM about_page_rels WHERE path = 'quotes'`)).toEqual([])
    expect(await rows(`SELECT path FROM about_page_rels WHERE path = 'collectionPhotos'`)).toEqual([])
    expect((await rows(`SELECT media_id FROM about_page_rels WHERE path = 'photos' ORDER BY "order"`)).map(({ media_id }) => media_id)).toEqual([1, 2, 3, 4])
    // No quotes record was deleted by the rollback.
    expect(await rows(`SELECT id FROM quotes ORDER BY id`)).toEqual([{ id: 1 }, { id: 2 }, { id: createdId }])

    // Re-up after a clean down works.
    await migrations[position].up(upArgs())
    expect(await rows(`SELECT COUNT(*) AS total FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ total: 1 }])
    expect((await rows(`SELECT media_id FROM about_page_rels WHERE path = 'collectionPhotos' ORDER BY "order"`)).map(({ media_id }) => media_id)).toEqual([2, 3])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // Reuse path: with only a matching published quote present, up() links it instead of creating a new record.
    // (The record created above stands in for pre-existing data; removing it here simulates a copy where the
    // quote already existed. Migrations never delete quotes rows — this is test setup SQL, not migration code.)
    await unlinkQuote()
    await run(`DELETE FROM quotes_locales WHERE _parent_id = ${createdId}`)
    await run(`DELETE FROM quotes WHERE id = ${createdId}`)
    await run(`UPDATE about_page_locales SET quote = '${LEGACY_EN}' WHERE _parent_id = 1 AND _locale = 'en'`)
    await run(`UPDATE about_page_locales SET quote = '${LEGACY_ZH}' WHERE _parent_id = 1 AND _locale = 'zh'`)
    await run(`INSERT INTO quotes (id, created_at, updated_at, _status) VALUES (5, '${stamp}', '${stamp}', 'published')`)
    await run(`INSERT INTO quotes_locales (text, author, _locale, _parent_id) VALUES
      ('${TEXT_EN}', 'Yu Youhan', 'en', 5), ('${TEXT_ZH}', '余友涵', 'zh', 5)`)
    await migrations[position].up(upArgs())
    expect(await rows(`SELECT id FROM quotes ORDER BY id`)).toEqual([{ id: 1 }, { id: 2 }, { id: 5 }])
    expect(await rows(`SELECT path, quotes_id FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ path: 'quotes', quotes_id: 5 }])
    expect(await rows(`SELECT quote FROM about_page_locales WHERE _parent_id = 1 ORDER BY _locale`)).toEqual([{ quote: null }, { quote: null }])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // P1: a published quote whose Chinese alone matches (the English differs) is NOT reused; a new bilingual
    // record is created and both legacy texts move into it whole. (Quote 5 from the reuse scenario still
    // matches fully, so remove it first to isolate the partial-match case.)
    await unlinkQuote()
    await run(`DELETE FROM quotes_locales WHERE _parent_id = 5`)
    await run(`DELETE FROM quotes WHERE id = 5`)
    await run(`UPDATE about_page_locales SET quote = '${LEGACY_EN}' WHERE _parent_id = 1 AND _locale = 'en'`)
    await run(`UPDATE about_page_locales SET quote = '${LEGACY_ZH}' WHERE _parent_id = 1 AND _locale = 'zh'`)
    await run(`INSERT INTO quotes (id, created_at, updated_at, _status) VALUES (7, '${stamp}', '${stamp}', 'published')`)
    await run(`INSERT INTO quotes_locales (text, author, _locale, _parent_id) VALUES
      ('A different English quote.', 'Someone', 'en', 7), ('${TEXT_ZH}', '余友涵', 'zh', 7)`)
    await migrations[position].up(upArgs())
    const zhOnlyCreated = await rows(`SELECT q.id FROM quotes q WHERE q.id NOT IN (1, 2, 5, 7) ORDER BY q.id`)
    expect(zhOnlyCreated).toHaveLength(1)
    const zhOnlyId = Number(zhOnlyCreated[0].id)
    expect(await rows(`SELECT text, author, _locale FROM quotes_locales WHERE _parent_id = ${zhOnlyId} ORDER BY _locale`)).toEqual([
      { text: TEXT_EN, author: 'Yu Youhan', _locale: 'en' },
      { text: TEXT_ZH, author: '余友涵', _locale: 'zh' },
    ])
    expect(await rows(`SELECT path, quotes_id FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ path: 'quotes', quotes_id: zhOnlyId }])

    // P1: both texts matching but the attribution differing also creates a new record instead of reusing.
    // (The bilingual record created by the zh-only scenario still matches fully, so remove it first.)
    await unlinkQuote()
    await run(`DELETE FROM quotes_locales WHERE _parent_id = ${zhOnlyId}`)
    await run(`DELETE FROM quotes WHERE id = ${zhOnlyId}`)
    await run(`UPDATE about_page_locales SET quote = '${LEGACY_EN}' WHERE _parent_id = 1 AND _locale = 'en'`)
    await run(`UPDATE about_page_locales SET quote = '${LEGACY_ZH}' WHERE _parent_id = 1 AND _locale = 'zh'`)
    await run(`INSERT INTO quotes (id, created_at, updated_at, _status) VALUES (20, '${stamp}', '${stamp}', 'published')`)
    await run(`INSERT INTO quotes_locales (text, author, _locale, _parent_id) VALUES
      ('${TEXT_EN}', 'Someone else', 'en', 20), ('${TEXT_ZH}', '余友涵', 'zh', 20)`)
    await migrations[position].up(upArgs())
    const authorMismatchCreated = await rows(`SELECT q.id FROM quotes q WHERE q.id NOT IN (1, 2, 7, 20) ORDER BY q.id`)
    expect(authorMismatchCreated).toHaveLength(1)
    const authorMismatchId = Number(authorMismatchCreated[0].id)
    expect(await rows(`SELECT quotes_id FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ quotes_id: authorMismatchId }])

    // P2: re-linking the about page quote to another record makes down() fail-closed with a manifest.
    await run(`UPDATE about_page_rels SET quotes_id = 2 WHERE parent_id = 1 AND path = 'quotes'`)
    await expect(migrations[position].down(upArgs())).rejects.toThrow(/re-linked to quotes\/2/)
    await run(`UPDATE about_page_rels SET quotes_id = ${authorMismatchId} WHERE parent_id = 1 AND path = 'quotes'`)

    // P2: editing the linked quote text after the migration makes down() refuse (fingerprint mismatch).
    await run(`UPDATE quotes_locales SET text = 'Edited after the migration' WHERE _parent_id = ${authorMismatchId} AND _locale = 'en'`)
    await expect(migrations[position].down(upArgs())).rejects.toThrow(/text was edited after the migration/)
    await run(`UPDATE quotes_locales SET text = '${TEXT_EN}' WHERE _parent_id = ${authorMismatchId} AND _locale = 'en'`)

    // The final state is still clean: a full down() works and removes the references and the sentinel.
    await migrations[position].down(upArgs())
    expect(await rows(`SELECT COUNT(*) AS total FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ total: 0 }])
    expect(await linkageRows()).toEqual([{ total: 0 }])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // P1 (thread L219): an attribution present in only one language stays in that language; nothing is
    // copied across, and the read-back handover check passes so the migration does not abort.
    await unlinkQuote()
    await run(`DELETE FROM quotes_locales WHERE _parent_id = ${authorMismatchId}`)
    await run(`DELETE FROM quotes WHERE id = ${authorMismatchId}`)
    await run(`UPDATE about_page_locales SET quote = '${TEXT_EN} — Yu Youhan' WHERE _parent_id = 1 AND _locale = 'en'`)
    await run(`UPDATE about_page_locales SET quote = '${TEXT_ZH}' WHERE _parent_id = 1 AND _locale = 'zh'`)
    await migrations[position].up(upArgs())
    const oneAuthor = await rows(`SELECT q.id FROM quotes q WHERE q.id NOT IN (1, 2, 7, 20) ORDER BY q.id`)
    expect(oneAuthor).toHaveLength(1)
    const oneAuthorId = Number(oneAuthor[0].id)
    expect(await rows(`SELECT author, _locale FROM quotes_locales WHERE _parent_id = ${oneAuthorId} ORDER BY _locale`)).toEqual([
      { author: 'Yu Youhan', _locale: 'en' },
      { author: '', _locale: 'zh' },
    ])

    // Adjacent edge: a monolingual legacy quote (Chinese only) creates a Chinese-only record, and an
    // unrelated quote row added to the collection afterwards does not block a clean rollback.
    await unlinkQuote()
    await run(`DELETE FROM quotes_locales WHERE _parent_id = ${oneAuthorId}`)
    await run(`DELETE FROM quotes WHERE id = ${oneAuthorId}`)
    await run(`UPDATE about_page_locales SET quote = NULL WHERE _parent_id = 1 AND _locale = 'en'`)
    await run(`UPDATE about_page_locales SET quote = '${LEGACY_ZH}' WHERE _parent_id = 1 AND _locale = 'zh'`)
    await migrations[position].up(upArgs())
    const monoCreated = await rows(`SELECT q.id FROM quotes q WHERE q.id NOT IN (1, 2, 7, 20) ORDER BY q.id`)
    expect(monoCreated).toHaveLength(1)
    const monoId = Number(monoCreated[0].id)
    expect(await rows(`SELECT _locale FROM quotes_locales WHERE _parent_id = ${monoId}`)).toEqual([{ _locale: 'zh' }])
    await run(`INSERT INTO quotes (id, created_at, updated_at, _status) VALUES (30, '${stamp}', '${stamp}', 'published')`)
    await run(`INSERT INTO quotes_locales (text, author, _locale, _parent_id) VALUES ('Unrelated external quote', NULL, 'en', 30)`)
    await migrations[position].down(upArgs())
    expect(await rows(`SELECT quote, _locale FROM about_page_locales WHERE _parent_id = 1 ORDER BY _locale`)).toEqual([
      { quote: null, _locale: 'en' },
      { quote: LEGACY_ZH, _locale: 'zh' },
    ])
    await run(`DELETE FROM quotes_locales WHERE _parent_id = 30`)
    await run(`DELETE FROM quotes WHERE id = 30`)

    // P2 (thread L277): an about page that never had a quote migrates and rolls back cleanly
    // (no reference and no sentinel is written, and the empty-linkage state skips the quote checks).
    await unlinkQuote()
    await run(`UPDATE about_page_locales SET quote = NULL WHERE _parent_id = 1`)
    await migrations[position].up(upArgs())
    expect(await rows(`SELECT COUNT(*) AS total FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ total: 0 }])
    expect(await linkageRows()).toEqual([{ total: 0 }])

    // A quote reference added without the migration linkage record is refused (reference tampering).
    await run(`INSERT INTO about_page_rels ("order", parent_id, path, quotes_id, media_id) VALUES (0, 1, 'quotes', 2, NULL)`)
    await expect(migrations[position].down(upArgs())).rejects.toThrow(/without the migration linkage record/)
    await run(`DELETE FROM about_page_rels WHERE path = 'quotes'`)

    // The never-had-quote state rolls back cleanly.
    await migrations[position].down(upArgs())
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  })

  // Review B1/B2: the quote the migration creates must be a normal quote — listed by the admin (draft reads
  // come from the versions table) and deletable once the about page no longer references it.
  it('creates the quote with a version row and leaves it deletable after it is removed from the about page', async () => {
    await run(`UPDATE about_page_locales SET quote = 'A quote only the admin test uses. — Reviewer' WHERE _parent_id = 1 AND _locale = 'en'`)
    await run(`UPDATE about_page_locales SET quote = '只给后台测试用的语录。——评审' WHERE _parent_id = 1 AND _locale = 'zh'`)
    await migrations[position].up(upArgs())
    const id = Number((await rows(`SELECT quotes_id FROM about_page_rels WHERE path = 'quotes'`))[0].quotes_id)

    for (const [locale, text, author] of [['en', 'A quote only the admin test uses.', 'Reviewer'], ['zh', '只给后台测试用的语录。', '评审']] as const) {
      const listed = await cms.find({ collection: 'quotes', draft: true, locale, pagination: false })
      expect(listed.docs.find((doc) => doc.id === id)).toMatchObject({ text, author, _status: 'published' })
    }
    expect((await cms.countVersions({ collection: 'quotes', where: { parent: { equals: id } } })).totalDocs).toBe(1)

    await expect(cms.delete({ collection: 'quotes', id })).rejects.toThrow(/aboutPage/)
    await cms.updateGlobal({ slug: 'aboutPage', data: { quotes: [] }, locale: 'en' })
    await cms.delete({ collection: 'quotes', id })
    expect(await rows(`SELECT id FROM quotes WHERE id = ${id}`)).toEqual([])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // The column matches the declared snapshot.
    expect((await rows(`PRAGMA foreign_key_list('about_page_rels')`)).find((key) => key.from === 'quotes_id')).toMatchObject({ table: 'quotes', on_delete: 'CASCADE' })

    // The linkage record outlives the quote, so down() still refuses rather than reading this as "never had a quote".
    await expect(migrations[position].down(upArgs())).rejects.toThrow(/quote reference was removed after the migration/)

    // Hand the next case a rolled-back database.
    await unlinkQuote()
    await migrations[position].down(upArgs())
  })

  it('keeps dash-rich text intact through the split and the rollback (review L236)', async () => {
    const DASH_EN = 'Painting — like life — is beautiful. — Yu Youhan'
    const DASH_ZH = '绘画——如生命——是美丽的。——余友涵'
    const STRIP_EN = 'Painting — like life — is beautiful.'
    const STRIP_ZH = '绘画——如生命——是美丽的。'
    await run(`UPDATE about_page_locales SET quote = '${DASH_EN}' WHERE _parent_id = 1 AND _locale = 'en'`)
    await run(`UPDATE about_page_locales SET quote = '${DASH_ZH}' WHERE _parent_id = 1 AND _locale = 'zh'`)
    const before = Number((await rows(`SELECT COUNT(*) AS c FROM quotes`))[0].c)
    await migrations[position].up(upArgs())
    expect(await rows(`SELECT COUNT(*) AS c FROM quotes`)).toEqual([{ c: before + 1 }])
    const dashId = Number((await rows(`SELECT q.id FROM quotes q ORDER BY q.id DESC LIMIT 1`))[0].id)
    // The stored text keeps its internal dashes; only the attribution is stripped (L236: no double strip).
    expect(await rows(`SELECT text, author, _locale FROM quotes_locales WHERE _parent_id = ${dashId} ORDER BY _locale`)).toEqual([
      { text: STRIP_EN, author: 'Yu Youhan', _locale: 'en' },
      { text: STRIP_ZH, author: '余友涵', _locale: 'zh' },
    ])
    expect(await rows(`SELECT path, quotes_id FROM about_page_rels WHERE path = 'quotes'`)).toEqual([{ path: 'quotes', quotes_id: dashId }])
    // Idempotent re-run leaves a single linkage record.
    await migrations[position].up(upArgs())
    expect(await linkageRows()).toEqual([{ total: 1 }])
    // A clean down restores the original legacy strings byte-for-byte.
    await migrations[position].down(upArgs())
    expect(await rows(`SELECT quote, _locale FROM about_page_locales WHERE _parent_id = 1 ORDER BY _locale`)).toEqual([
      { quote: DASH_EN, _locale: 'en' },
      { quote: DASH_ZH, _locale: 'zh' },
    ])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  })
})

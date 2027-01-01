import { preservePrefaceMigration } from '../../setup/preserve-preface-migration'
import { sql } from '@payloadcms/db-sqlite'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getArchive } from '../../../src/lib/content/archive'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('artwork_languages'))
let cms: Payload
const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
const rows = async (statement: string) =>
  (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

it('keeps published works public in both languages, drafts private, and can be undone', async () => {
  await cms.db.migrate({ migrations: migrations.slice(0, position) })
  await run(`INSERT INTO taxonomy_terms (id, kind, slug) VALUES (1, 'genre', 'figure')`)
  await run(`INSERT INTO media (id, filename, credit, copyright) VALUES (1, 'plate.webp', 'Studio', 'Studio')`)
  await run(`INSERT INTO artworks (id, slug, year, _status) VALUES (1, 'public', 1985, 'published'), (2, 'draft', 1986, 'draft')`)
  await run(`INSERT INTO artworks (id, slug, year, _status) VALUES (3, 'english-body', 1987, 'published')`)
  const body = JSON.stringify({ root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text: 'English body' }] }] } })
  await run(`INSERT INTO artworks_locales (title, body, _locale, _parent_id) VALUES ('Body', '${body}', 'en', 3), ('正文', NULL, 'zh', 3)`)
  await run(`INSERT INTO artworks_locales (title, summary, _locale, _parent_id) VALUES
    ('Public', 'English summary', 'en', 1), ('公开', NULL, 'zh', 1), ('Draft', NULL, 'en', 2)`)
  await run(`INSERT INTO artworks_rels ("order", parent_id, path, taxonomy_terms_id, media_id) VALUES (1, 1, 'genre', 1, NULL), (1, 1, 'images', NULL, 1)`)
  await run(`INSERT INTO _artworks_v (id, parent_id, version_slug, version_year, version__status, latest, created_at, updated_at, version_updated_at, version_created_at) VALUES
    (1, 1, 'public', 1985, 'published', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
    (2, 1, 'public', 1999, 'draft', 1, '2099-01-02T00:00:00.000Z', '2099-01-02T00:00:00.000Z', '2099-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`)
  await run(`INSERT INTO _artworks_v_locales (version_title, _locale, _parent_id) VALUES
    ('Public', 'en', 1), ('公开', 'zh', 1), ('Next', 'en', 2), ('下一版', 'zh', 2)`)
  await run(`INSERT INTO _artworks_v_rels ("order", parent_id, path, media_id) VALUES (1, 2, 'version.images', 1)`)
  const before = await rows('SELECT id, "order", parent_id, path, taxonomy_terms_id, media_id FROM artworks_rels ORDER BY id')

  const warn = vi.spyOn(cms.logger, 'warn')
  await cms.db.migrate()
  expect(warn.mock.calls.flat().join('\n')).toMatch(/English summary and now shows none: public/)
  expect(warn.mock.calls.flat().join('\n')).toMatch(/English body and now shows none: english-body/)
  const [en, zh] = await Promise.all([getArchive('en'), getArchive('zh')])
  const published = (entries: typeof en.entries) => entries.find(({ slug }) => slug === 'public')
  expect(published(en.entries)).toMatchObject({ title: 'Public', summary: 'English summary', genre: ['figure'] })
  expect(published(zh.entries)).toMatchObject({ title: '公开', summary: undefined, genre: ['figure'] })
  expect(await rows('SELECT id, "order", parent_id, path, taxonomy_terms_id, media_id FROM artworks_rels ORDER BY id')).toEqual(before)
  expect(await cms.findByID({ collection: 'artworks', id: 1, locale: 'zh', draft: true, depth: 0 }))
    .toMatchObject({ title: '下一版', year: 1999, images: [1], _status: 'draft', baseLocale: 'zh', publishedOnce: 'en,zh' })
  expect(await rows('SELECT published_once FROM artworks WHERE id = 2')).toEqual([{ published_once: null }])
  await cms.update({ collection: 'artworks', id: 1, locale: 'en', data: { _status: 'draft' } })
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])

  await run(`UPDATE payload_migrations SET batch = (SELECT MIN(batch) FROM payload_migrations) WHERE name LIKE '%artwork_body_merge'`)
  await preservePrefaceMigration(cms)
  await cms.db.migrateDown()
  // Published in Chinese only, which the earlier version cannot show without the English text.
  expect(warn.mock.calls.flat().join('\n')).toMatch(/now drafts: public/)
  expect(await rows('SELECT id, _status FROM artworks ORDER BY id')).toEqual([{ id: 1, _status: 'draft' }, { id: 2, _status: 'draft' }, { id: 3, _status: 'published' }])
  expect(await rows('SELECT version__status FROM _artworks_v WHERE id < 3 ORDER BY id')).toEqual([{ version__status: 'published' }, { version__status: 'draft' }])
  expect(await rows('SELECT path, taxonomy_terms_id, media_id FROM artworks_rels ORDER BY path')).toEqual([
    { path: 'genre', taxonomy_terms_id: 1, media_id: null }, { path: 'images', taxonomy_terms_id: null, media_id: 1 }])
  await run(`UPDATE artworks SET _status = 'published' WHERE id = 1`)
  await cms.db.migrate({ migrations: migrations.filter(({ name }) => !name.endsWith('exhibition_preface')) })
  expect((await getArchive('zh')).entries.map(({ slug }) => slug)).toContain('public')
  await run(`UPDATE payload_migrations SET batch = (SELECT MIN(batch) FROM payload_migrations) WHERE name LIKE '%artwork_body_merge'`)
  await preservePrefaceMigration(cms)
  await cms.db.migrateDown()
  expect(await rows('SELECT _status FROM artworks WHERE id = 1')).toEqual([{ _status: 'published' }])
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

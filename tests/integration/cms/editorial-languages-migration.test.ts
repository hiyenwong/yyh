import { preservePrefaceMigration } from '../../setup/preserve-preface-migration'
import { sql } from '@payloadcms/db-sqlite'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Migration, Payload } from 'payload'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getArchive } from '../../../src/lib/content/archive'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('editorial_languages'))
const tables = ['exhibitions', 'articles', 'publications', 'biography_events']
let cms: Payload
const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
const rows = async (statement: string) =>
  (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

it('keeps published records public, lists text that disappears, and can be undone', async () => {
  await cms.db.migrate({ migrations: migrations.slice(0, position) })
  await run(`INSERT INTO media (id, filename, credit, copyright) VALUES (1, 'plate.webp', 'Studio', 'Studio')`)
  const time = `'2026-01-01T00:00:00.000Z'`
  for (const table of tables) {
    await run(`INSERT INTO ${table} (id, slug, _status) VALUES (1, '${table}-public', 'published'), (2, '${table}-draft', 'draft')`)
    await run(`INSERT INTO ${table}_locales (title, summary, _locale, _parent_id) VALUES
      ('Public', 'English summary', 'en', 1), ('公开', '中文摘要', 'zh', 1), ('Draft', NULL, 'en', 2)`)
    await run(`INSERT INTO _${table}_v (id, parent_id, version_slug, version__status, latest, created_at, updated_at, version_updated_at, version_created_at) VALUES
      (1, 1, '${table}-public', 'published', 0, ${time}, ${time}, ${time}, ${time}),
      (2, 1, '${table}-public', 'draft', 1, '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', ${time})`)
    await run(`INSERT INTO _${table}_v_locales (version_title, version_summary, _locale, _parent_id) VALUES
      ('Public', 'English summary', 'en', 1), ('公开', '中文摘要', 'zh', 1), ('Next', NULL, 'en', 2), ('下一版', NULL, 'zh', 2)`)
  }
  await run(`UPDATE exhibitions_locales SET city = 'Shenzhen' WHERE _parent_id = 1 AND _locale = 'en'`)
  await run(`INSERT INTO exhibitions_rels ("order", parent_id, path, media_id) VALUES (1, 1, 'gallery', 1)`)
  await run(`INSERT INTO articles (id, slug, _status) VALUES (3, 'borrowed', 'published'), (4, 'title-only', 'published'), (5, 'essay', 'published')`)
  const blank = JSON.stringify(plainTextBody([''])), essay = JSON.stringify(plainTextBody(['Essay']))
  await run(`INSERT INTO articles_locales (title, body, _locale, _parent_id) VALUES ('Borrowed', '${essay}', 'en', 3), ('借用', '${blank}', 'zh', 3),
    ('Title', NULL, 'en', 4), ('标题', NULL, 'zh', 4), ('Essay', '${essay}', 'en', 5), ('文章', '${essay}', 'zh', 5)`)
  await run(`UPDATE publications_locales SET body = '${essay}' WHERE _parent_id = 1 AND _locale = 'en'`)
  await run(`UPDATE publications_locales SET body = '${blank}' WHERE _parent_id = 1 AND _locale = 'zh'`)
  // HIY-64 (#22) 的摘要并入正文预检是 fail-closed：本套种子数据只测语言迁移，
  // 将出版物摘要（live 与 draft）置空，避免与第 22 号迁移的人工裁决冲突面相交。
  await run(`UPDATE publications_locales SET summary = NULL`)
  await run(`UPDATE _publications_v_locales SET version_summary = NULL`)
  await run(`UPDATE exhibitions_locales SET body = '${essay}' WHERE _parent_id = 1 AND _locale = 'en'`)
  // HIY-65（第 24 号迁移）的生平摘要并入正文预检是 fail-closed：本套种子数据只测语言迁移，
  // 将生平事件摘要（live 与 draft）置空，避免与该迁移的人工裁决冲突面相交。
  await run(`UPDATE biography_events_locales SET summary = NULL`)
  await run(`UPDATE _biography_events_v_locales SET version_summary = NULL`)
  const before = await rows('SELECT * FROM exhibitions_rels')

  const warn = vi.spyOn(cms.logger, 'warn')
  await cms.db.migrate()
  const log = () => warn.mock.calls.flat().join('\n')
  expect(log()).toContain('exhibitions whose Chinese page showed the English city and now shows none: exhibitions-public')
  expect(log()).toContain('articles without text of their own in one language, now drafts in it: borrowed (zh)')
  // A stored body without words never showed the English one.
  expect(log()).toContain('exhibitions whose Chinese page showed the English body and now shows none: exhibitions-public')
  expect(log()).not.toContain('publications whose Chinese page showed the English body')
  const slugs = async (locale: 'en' | 'zh') => (await getArchive(locale)).entries.map(({ slug }) => slug).sort()
  const everyTable = tables.map((table) => `${table}-public`)
  expect(await slugs('en')).toEqual([...everyTable, 'borrowed', 'essay', 'title-only'].sort())
  expect(await slugs('zh')).toEqual([...everyTable, 'essay', 'title-only'].sort())
  expect(await rows('SELECT * FROM exhibitions_rels')).toEqual(before)
  for (const collection of ['exhibitions', 'articles', 'publications', 'biographyEvents'] as const) {
    expect(await cms.findByID({ collection, id: 1, locale: 'zh', draft: true, depth: 0 })).toMatchObject({ title: '下一版', _status: 'draft', baseLocale: 'zh', publishedOnce: 'en,zh' })
    expect(await cms.findByID({ collection, id: 2, locale: 'en', draft: true, depth: 0 })).toMatchObject({ publishedOnce: null })
  }
  await cms.update({ collection: 'publications', id: 1, locale: 'en', data: { _status: 'draft' } })
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])

  // migrateDown 按“最后一批”整批回退：把后于本迁移的 article_body_merge 挪进第一批，
  // 让最后一批与无它时完全一致（它的 down 在有数据时本就会拒绝）。
  // HIY-65 的生平并入同理：只有标题的事件以标题成文并留有备份（DC-007），down 一样拒绝。
  await run(`UPDATE payload_migrations SET batch = (SELECT MIN(batch) FROM payload_migrations) WHERE name LIKE '%article_body_merge' OR name LIKE '%biography_body_merge'`)
  await preservePrefaceMigration(cms)
  await cms.db.migrateDown()
  expect(log()).toContain('publications published in one language only, now drafts: publications-public')
  // Public again, because the migration had hidden its Chinese title and no editor did.
  expect(log()).not.toMatch(/articles published in one language only/)
  expect(await rows('SELECT slug, _status FROM articles ORDER BY id')).toEqual([
    { slug: 'articles-public', _status: 'published' }, { slug: 'articles-draft', _status: 'draft' }, { slug: 'borrowed', _status: 'published' },
    { slug: 'title-only', _status: 'published' }, { slug: 'essay', _status: 'published' }])
  expect(await rows('SELECT version__status FROM _biography_events_v ORDER BY id')).toEqual([{ version__status: 'published' }, { version__status: 'draft' }])
  expect(await rows('SELECT media_id FROM exhibitions_rels')).toEqual([{ media_id: 1 }])
  await cms.db.migrate({ migrations: migrations.filter(({ name }) => !name.endsWith('exhibition_preface')) })
  expect(await slugs('zh')).toEqual(everyTable.filter((slug) => !slug.startsWith('publications')).concat('essay', 'title-only').sort())
  expect(await slugs('en')).toContain('borrowed')
  expect(await rows("SELECT published_once FROM articles WHERE slug = 'borrowed'")).toEqual([{ published_once: 'en,zh' }])
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

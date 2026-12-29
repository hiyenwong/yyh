import { preservePrefaceMigration } from '../../setup/preserve-preface-migration'
import { sql } from '@payloadcms/db-sqlite'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getArchive } from '../../../src/lib/content/archive'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('quotes_and_home_drafts'))
let cms: Payload
const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
const rows = async (statement: string) =>
  (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

it('turns home page articles into quotes, keeps the page public, and can be undone', async () => {
  await cms.db.migrate({ migrations: migrations.slice(0, position) })
  await run(`INSERT INTO articles (id, slug, type, _status) VALUES (1, 'essay', 'literature', 'published'), (2, 'untitled', 'literature', 'published'), (3, 'hidden', 'literature', 'draft')`)
  await run(`INSERT INTO articles_locales (title, summary, author, _locale, _parent_id) VALUES
    ('Essay', 'English excerpt', 'Critic', 'en', 1), ('文章', '中文摘录', '评论家', 'zh', 1),
    ('Only a title', NULL, NULL, 'en', 2), ('只有标题', '', NULL, 'zh', 2),
    ('Hidden', 'Hidden excerpt', NULL, 'en', 3), ('未发布', '未发布摘录', NULL, 'zh', 3)`)
  await run(`INSERT INTO exhibitions (id, slug, _status) VALUES (7, 'show', 'published')`)
  await run(`INSERT INTO exhibitions_locales (title, _locale, _parent_id) VALUES ('Show', 'en', 7), ('展览', 'zh', 7)`)
  await run(`INSERT INTO home_page (id) VALUES (1)`)
  await run(`INSERT INTO home_page_locales (introduction, _locale, _parent_id) VALUES ('Existing introduction', 'en', 1)`)
  await run(`INSERT INTO home_page_rels ("order", parent_id, path, articles_id, exhibitions_id) VALUES
    (1, 1, 'quotes', 2, NULL), (2, 1, 'quotes', 1, NULL), (3, 1, 'quotes', 3, NULL), (1, 1, 'featuredExhibitions', NULL, 7)`)

  await run(`INSERT INTO taxonomy_terms (id, kind, slug) VALUES (1, 'genre', 'figure'), (2, 'genre', 'abstract'), (3, 'genre', 'still-life')`)
  await run(`INSERT INTO artworks (id, slug, _status) VALUES (1, 'abstract-a', 'published'), (2, 'figure-a', 'published'),
    (3, 'both', 'published'), (4, 'still', 'published'), (5, 'abstract-b', 'published'), (6, 'none', 'published')`)
  await run(`INSERT INTO artworks_locales (title, _locale, _parent_id) SELECT slug, 'en', id FROM artworks UNION ALL SELECT slug, 'zh', id FROM artworks`)
  await run(`INSERT INTO artworks_rels (parent_id, path, taxonomy_terms_id) VALUES
    (1, 'genre', 2), (2, 'genre', 1), (3, 'genre', 2), (3, 'genre', 1), (4, 'genre', 3), (5, 'genre', 2)`)
  await run(`INSERT INTO home_page_rels ("order", parent_id, path, artworks_id) VALUES
    (1, 1, 'featuredWorks', 5), (2, 1, 'featuredWorks', 2), (3, 1, 'featuredWorks', 1),
    (4, 1, 'featuredWorks', 3), (5, 1, 'featuredWorks', 6), (6, 1, 'featuredWorks', 4)`)
  await run(`INSERT INTO media (id, filename, credit, copyright) VALUES (1, 'logo.webp', 'Studio', 'Studio')`)
  await run(`INSERT INTO site_settings (id, studio_email, studio_logo_id) VALUES (1, 'studio@example.test', 1)`)
  await run(`INSERT INTO site_settings_social_links (_order, _parent_id, id, url) VALUES (1, 1, 'link', 'https://example.test')`)

  // Reading through Payload needs every table in its current shape.
  await cms.db.migrate()
  const zh = await getArchive('zh')
  expect(zh.featuredQuotes).toMatchObject([
    { text: '只有标题', href: '/zh/articles/untitled' },
    { text: '中文摘录', author: '评论家', href: '/zh/articles/essay' },
  ])
  const en = await getArchive('en')
  expect(en).toMatchObject({
    intro: 'Existing introduction', studioEmail: 'studio@example.test',
    homeWorks: { figure: ['figure-a', 'both'], abstract: ['abstract-b', 'abstract-a', 'both'], landscape: [], other: ['none', 'still'] },
  })
  expect(await rows('SELECT url FROM site_settings_social_links')).toEqual([{ url: 'https://example.test' }])
  const { docs } = await cms.find({ collection: 'quotes', draft: true, locale: 'en', sort: 'id' })
  expect(docs.map(({ text, _status }) => [text, _status])).toEqual([
    ['Only a title', 'published'], ['English excerpt', 'published'], ['Hidden excerpt', 'draft'],
  ])
  const migrated = await cms.updateGlobal({ slug: 'homePage', locale: 'en', depth: 0, draft: true, data: { introduction: 'Edited later', abstractWorks: [5, 1], quotes: docs.slice(0, 2).map(({ id }) => id) } })
  expect(migrated).toMatchObject({ figureWorks: [2, 3], abstractWorks: [5, 1], studioLogo: 1, quotes: docs.slice(0, 2).map(({ id }) => id), featuredExhibitions: [7] })
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])

  // migrateDown 按“最后一批”整批回退：把后于本迁移的 article_body_merge 挪进第一批，
  // 让最后一批与无它时完全一致（它的 down 在有数据时本就会拒绝）。
  await run(`UPDATE payload_migrations SET batch = (SELECT MIN(batch) FROM payload_migrations) WHERE name LIKE '%article_body_merge'`)
  await preservePrefaceMigration(cms)
  await cms.db.migrateDown()
  expect(await rows(`SELECT artworks_id FROM home_page_rels WHERE path = 'featuredWorks' ORDER BY "order"`))
    .toEqual([2, 5, 1, 3, 6, 4].map((id) => ({ artworks_id: id })))
  expect(await rows('SELECT studio_email, studio_logo_id FROM site_settings')).toEqual([{ studio_email: 'studio@example.test', studio_logo_id: 1 }])
  expect(await rows('SELECT introduction FROM home_page_locales')).toEqual([{ introduction: 'Existing introduction' }])
  expect(await rows('SELECT url FROM site_settings_social_links')).toEqual([{ url: 'https://example.test' }])
  expect(await rows(`SELECT articles_id FROM home_page_rels WHERE path = 'quotes' ORDER BY "order"`))
    .toEqual([{ articles_id: 2 }, { articles_id: 1 }, { articles_id: 3 }])
  expect(await rows(`SELECT exhibitions_id FROM home_page_rels WHERE path = 'featuredExhibitions'`)).toEqual([{ exhibitions_id: 7 }])
  expect(await rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE '%quotes%' OR name LIKE '\\_home\\_page\\_v%' ESCAPE '\\')`)).toEqual([])
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

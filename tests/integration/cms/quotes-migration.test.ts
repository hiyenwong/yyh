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
  await run(`INSERT INTO home_page (id) VALUES (1)`)
  await run(`INSERT INTO home_page_locales (introduction, _locale, _parent_id) VALUES ('Existing introduction', 'en', 1)`)
  await run(`INSERT INTO home_page_rels ("order", parent_id, path, articles_id, exhibitions_id) VALUES
    (1, 1, 'quotes', 2, NULL), (2, 1, 'quotes', 1, NULL), (3, 1, 'quotes', 3, NULL), (1, 1, 'featuredExhibitions', NULL, 7)`)

  await cms.db.migrate({ migrations: migrations.slice(0, position + 1) })
  const zh = await getArchive('zh')
  expect(zh.featuredQuotes).toMatchObject([
    { text: '只有标题', href: '/zh/articles/untitled' },
    { text: '中文摘录', author: '评论家', href: '/zh/articles/essay' },
  ])
  expect((await getArchive('en')).intro).toBe('Existing introduction')
  const { docs } = await cms.find({ collection: 'quotes', draft: true, locale: 'en', sort: 'id' })
  expect(docs.map(({ text, _status }) => [text, _status])).toEqual([
    ['Only a title', 'published'], ['English excerpt', 'published'], ['Hidden excerpt', 'draft'],
  ])
  const migrated = await cms.updateGlobal({ slug: 'homePage', locale: 'en', depth: 0, draft: true, data: { introduction: 'Edited later' } })
  expect(migrated).toMatchObject({ quotes: docs.map(({ id }) => id), featuredExhibitions: [7] })
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])

  await cms.db.migrateDown()
  expect(await rows(`SELECT articles_id FROM home_page_rels WHERE path = 'quotes' ORDER BY "order"`))
    .toEqual([{ articles_id: 2 }, { articles_id: 1 }, { articles_id: 3 }])
  expect(await rows(`SELECT exhibitions_id FROM home_page_rels WHERE path = 'featuredExhibitions'`)).toEqual([{ exhibitions_id: 7 }])
  expect(await rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE '%quotes%' OR name LIKE '\\_home\\_page\\_v%' ESCAPE '\\')`)).toEqual([])
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

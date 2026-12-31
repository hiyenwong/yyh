import { sql } from '@payloadcms/db-sqlite'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('article_body_merge'))
const time = `'2026-01-01T00:00:00.000Z'`
let cms: Payload
const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
const rows = async (statement: string) =>
  (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]
const columns = async (table: string) => Object.fromEntries((await rows(`PRAGMA table_info(${table})`)).map((column) => [column.name, column]))

const doc = (...paragraphs: string[]) => ({
  root: {
    type: 'root', direction: null, format: '', indent: 0, version: 1,
    children: paragraphs.map((text) => ({
      type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
      children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
    })),
  },
})
const body = (...paragraphs: string[]) => JSON.stringify(doc(...paragraphs))
const plain = (text: string) => text

beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

// 三篇文章：摘要+正文（合并）、只有摘要（摘要成文）、开头已有摘要（去重不翻倍）。
// 另有两条历史草稿：一条有待合并的摘要，一条已处理过的旧备份（模拟重跑保护）。
async function seed() {
  await run(`INSERT INTO articles (id, slug, base_locale, published_once) VALUES (1, 'merge-me', 'en', 'en,zh'), (2, 'summary-only', 'en', 'en,zh'), (3, 'already', 'en', 'en,zh')`)
  await run(`INSERT INTO articles_locales (title, summary, body, _locale, _parent_id, _status) VALUES
    ('Essay', 'English summary.', '${body('English body.')}', 'en', 1, 'published'), ('文章', '中文摘要。', '${body('中文正文。')}', 'zh', 1, 'published'),
    ('Excerpt', 'Only summary.', NULL, 'en', 2, 'published'), ('节选', '只有摘要。', NULL, 'zh', 2, 'published'),
    ('Dup', 'Same text.', '${body('Same text.', 'More body.')}', 'en', 3, 'published'), ('重复', '同样的文字。', '${body('同样的文字。', '更多正文。')}', 'zh', 3, 'published')`)
  await run(`INSERT INTO _articles_v (id, parent_id, version_slug, version_base_locale, version_published_once, latest, created_at, updated_at, version_updated_at, version_created_at) VALUES
    (1, 1, 'merge-me', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time}),
    (2, 1, 'merge-me', 'en', 'en,zh', 1, '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', ${time})`)
  await run(`INSERT INTO _articles_v_locales (version_title, version_summary, version_body, _locale, _parent_id, version__status) VALUES
    ('Essay', 'Version summary.', '${body('Version body.')}', 'en', 1, 'published'), ('文章', '版本摘要。', '${body('版本正文。')}', 'zh', 1, 'published'),
    ('Draft', 'Draft summary.', '${body('Draft body.')}', 'en', 2, 'draft'), ('草稿', '草稿摘要。', '${body('草稿正文。')}', 'zh', 2, 'draft')`)
}

it('merges article summaries into bodies, backs originals up, refuses to roll back over data', async () => {
  await cms.db.migrate({ migrations: migrations.slice(0, position) })
  await seed()
  const before = { articles: await rows('SELECT * FROM articles ORDER BY id'), locales: await rows('SELECT * FROM articles_locales ORDER BY _parent_id, _locale') }

  const info = vi.spyOn(cms.logger, 'info')
  await cms.db.migrate()
  const logged = info.mock.calls.flat().join('\n')
  expect(logged).toContain('3 articles rows, 3 with a summary, 2 would change')
  expect(logged).toContain('2 article versions rows, 2 with a summary, 2 would change')

  // 摘要段在前接原正文；只有摘要的以摘要成文；开头已一致的没有翻倍。
  const textOf = async (id: number, locale: string) => {
    const found = (await rows(`SELECT body FROM articles_locales WHERE _parent_id = ${id} AND _locale = '${locale}'`))[0]
    return JSON.parse(String(found.body)).root.children.map((paragraph: { children: { text: string }[] }) => paragraph.children.map((child) => child.text).join('')).join('\n')
  }
  expect(await textOf(1, 'en')).toBe(plain('English summary.\nEnglish body.'))
  expect(await textOf(1, 'zh')).toBe(plain('中文摘要。\n中文正文。'))
  expect(await textOf(2, 'en')).toBe(plain('Only summary.'))
  expect(await textOf(3, 'en')).toBe(plain('Same text.\nMore body.'))
  expect(await textOf(3, 'zh')).toBe(plain('同样的文字。\n更多正文。'))

  // 原正文备份、原摘要保留、发布状态未动、行未增删。
  const backup = JSON.parse(String((await rows(`SELECT body_backup FROM articles WHERE id = 1`))[0].body_backup))
  expect(backup.en.root.children[0].children[0].text).toBe('English body.')
  expect(backup.zh.root.children[0].children[0].text).toBe('中文正文。')
  expect((await rows(`SELECT summary FROM articles_locales WHERE _parent_id = 1 AND _locale = 'en'`))[0].summary).toBe('English summary.')
  expect(await rows('SELECT id, slug FROM articles ORDER BY id')).toEqual(before.articles.map(({ id, slug }) => ({ id, slug })))
  expect(await rows('SELECT COUNT(*) AS n FROM articles_locales')).toEqual([{ n: 6 }])

  // 搜索文字由正文纯文字回填（两种语言在一列）。
  expect((await rows(`SELECT search_text FROM articles WHERE id = 1`))[0].search_text).toBe(plain('English summary.\nEnglish body.\n中文摘要。\n中文正文。'))

  // 历史草稿同样合并。
  const versionText = String((await rows(`SELECT version_body FROM _articles_v_locales WHERE _parent_id = 1 AND _locale = 'en'`))[0].version_body)
  expect(JSON.parse(versionText).root.children[0].children[0].text).toBe('Version summary.')
  expect(JSON.parse(String((await rows(`SELECT version_body_backup FROM _articles_v WHERE id = 1`))[0].version_body_backup)).en.root.children[0].children[0].text).toBe('Version body.')

  // 跑过再跑：已处理的记录带备份标记，不重复并入。
  await migrations[position].up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never)
  expect(await textOf(1, 'en')).toBe(plain('English summary.\nEnglish body.'))

  // 迁移后的 API：搜索文字由钩子维护（en 在 zh 前），正文必填（摘要不再算数）。
  const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '新文章', body: doc('新正文。') } as never })
  expect(await rows(`SELECT search_text FROM articles WHERE id = ${created.id}`)).toEqual([{ search_text: '新正文。' }])
  await cms.update({ collection: 'articles', id: created.id, locale: 'en', data: { title: 'New', body: doc('New body.') } as never })
  expect((await rows(`SELECT search_text FROM articles WHERE id = ${created.id}`))[0].search_text).toBe(plain('New body.\n新正文。'))

  // 只存了中文正文的文章，发布英文被拒（双语各自校验正文）。
  const zhOnly = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '仅中文', body: doc('中文。') } as never })
  await expect(cms.update({ collection: 'articles', id: zhOnly.id, locale: 'en', draft: false, data: { _status: 'published', title: 'English title' } as never }))
    .rejects.toThrow(/body/i)
  // 只有摘要没有正文的文章，发布被拒：摘要不满足发布条件。
  const summaryOnly = await cms.create({ collection: 'articles', locale: 'en', draft: true, data: { title: 'Excerpt attempt', summary: 'Just a summary.' } as never })
  await expect(cms.update({ collection: 'articles', id: summaryOnly.id, locale: 'en', draft: false, data: { _status: 'published' } as never }))
    .rejects.toThrow(/body/i)
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])

  // 回退＝快照恢复：有数据时 down 拒绝。直接调迁移函数断言拒绝信息；经 payload migrate:down
  // 调用时同一错误会被记录后进程退出 1（实测见 CLI 行为），deploy 即失败止步。
  await expect(migrations[position].down({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never))
    .rejects.toThrow(/restore the pre-migration snapshot/)
  expect(await textOf(1, 'en')).toBe(plain('English summary.\nEnglish body.'))
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

it('drops the added columns on rollback only while no row holds a backup, and a failure leaves nothing half done', async () => {
  await cms.db.migrate()
  // 一条尚未处理的记录（raw 插入，备份列为 NULL），失败注入才有合并语句可拦。
  await run(`INSERT INTO articles (id, slug, base_locale, published_once) VALUES (9, 'latecomer', 'en', 'en,zh')`)
  await run(`INSERT INTO articles_locales (title, summary, body, _locale, _parent_id, _status) VALUES ('Late', 'Late summary.', NULL, 'en', 9, 'published')`)
  // 失败注入：合并中途炸掉，整批回滚、原样可重跑。
  const dump = async () => ({ articles: await rows('SELECT * FROM articles ORDER BY id'), locales: await rows('SELECT * FROM articles_locales ORDER BY rowid') })
  await run(`CREATE TRIGGER stop_merge BEFORE UPDATE ON articles_locales BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
  await run(`DELETE FROM payload_migrations WHERE name LIKE '%article_body_merge'`)
  const before = await dump()
  await expect(cms.db.migrate()).rejects.toThrow()
  expect(await dump()).toEqual(before)
  await run('DROP TRIGGER stop_merge')
  await cms.db.migrate()
  expect(await textOfRefreshed()).toBe(plain('English summary.\nEnglish body.'))
  const late = String((await rows(`SELECT body FROM articles_locales WHERE _parent_id = 9 AND _locale = 'en'`))[0].body)
  expect(JSON.parse(late).root.children[0].children[0].text).toBe('Late summary.')

  // 清空记录后 down 才放行列删除。
  await run(`INSERT INTO payload_migrations (name, batch) VALUES ('${migrations[position].name}', (SELECT MAX(batch) + 1 FROM payload_migrations))`)
  await run('DELETE FROM _articles_v_locales')
  await run('DELETE FROM _articles_v')
  await run('DELETE FROM articles_locales')
  await run('DELETE FROM articles')
  await cms.db.migrateDown()
  expect(Object.keys(await columns('articles'))).not.toContain('search_text')
  expect(Object.keys(await columns('articles'))).not.toContain('body_backup')
  expect(Object.keys(await columns('_articles_v'))).not.toContain('version_search_text')
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

it('keeps unpublished draft text out of live search_text and hides system columns from non-managers', async () => {
  await run(`DELETE FROM payload_migrations WHERE name LIKE '%article_body_merge'`)
  await cms.db.migrate()
  const { searchArchive } = await import('../../../src/lib/content/search')
  const created = await cms.create({ collection: 'articles', locale: 'zh', draft: true, data: { title: '单语公开', body: doc('公开中文正文。') } as never })
  await cms.update({ collection: 'articles', id: created.id, locale: 'en', draft: true, data: { title: 'Secret EN', body: doc('SECRET_UNPUBLISHED_EN') } as never })
  await cms.update({ collection: 'articles', id: created.id, locale: 'zh', data: { _status: 'published' } as never })
  expect((await rows(`SELECT search_text FROM articles WHERE id = ${created.id}`))[0].search_text).toBe('公开中文正文。')
  expect((await searchArchive('zh', 'SECRET_UNPUBLISHED_EN', 1)).totalDocs).toBe(0)
  expect((await searchArchive('zh', '公开中文正文', 1)).totalDocs).toBe(1)
  const anon = await cms.findByID({ collection: 'articles', id: created.id, locale: 'zh', overrideAccess: false })
  expect('searchText' in anon).toBe(false)
  expect('bodyBackup' in anon).toBe(false)

  // 发布英文后再保存新的英文草稿，重发中文时 live search_text 仍只保留已公开英文，不泄露新草稿。
  await cms.update({ collection: 'articles', id: created.id, locale: 'en', data: { body: doc('PUBLIC_EN_V1'), _status: 'published' } as never })
  await cms.update({ collection: 'articles', id: created.id, locale: 'en', draft: true, data: { body: doc('SECRET_EN_V2') } as never })
  await cms.update({ collection: 'articles', id: created.id, locale: 'zh', data: { body: doc('公开中文第二版。'), _status: 'published' } as never })
  expect((await rows(`SELECT search_text FROM articles WHERE id = ${created.id}`))[0].search_text).toBe('PUBLIC_EN_V1\n公开中文第二版。')
  expect((await searchArchive('zh', 'SECRET_EN_V2', 1)).totalDocs).toBe(0)

  // 下线英文后，live search_text 立即移除英文正文。
  await cms.update({ collection: 'articles', id: created.id, locale: 'en', data: { _status: 'draft' } as never })
  expect((await rows(`SELECT search_text FROM articles WHERE id = ${created.id}`))[0].search_text).toBe('公开中文第二版。')
  expect((await searchArchive('zh', 'PUBLIC_EN_V1', 1)).totalDocs).toBe(0)
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

async function textOfRefreshed() {
  const found = (await rows(`SELECT body FROM articles_locales WHERE _parent_id = 1 AND _locale = 'en'`))[0]
  return JSON.parse(String(found.body)).root.children.map((paragraph: { children: { text: string }[] }) => paragraph.children.map((child) => child.text).join('')).join('\n')
}

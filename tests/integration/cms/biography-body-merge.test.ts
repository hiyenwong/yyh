import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sql } from '@payloadcms/db-sqlite'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Migration, Payload } from 'payload'
import { mergeListSearchAndWhere } from 'payload/shared'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('hiy65_biography_body_merge'))
const migrationName = migrations[position].name
const time = `'2026-01-01T00:00:00.000Z'`
let cms: Payload
const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
const rows = async (statement: string) =>
  (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]
const columns = async (table: string) => Object.fromEntries((await rows(`PRAGMA table_info(${table})`)).map((column) => [column.name, column]))

beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

// 三条事件：摘要+正文（合并）、只有摘要（摘要成文）、开头已有摘要（去重不翻倍）。
// 另有两条历史草稿：一条有待合并的摘要，一条已处理过的旧备份（模拟重跑保护）。
async function seed() {
  await run(`INSERT INTO media (id, filename) VALUES (1, 'legacy.webp')`)
  await run(`INSERT INTO biography_events (id, slug, base_locale, published_once, image_id, sort_order) VALUES
    (1, 'merge-me', 'en', 'en,zh', 1, 0), (2, 'summary-only', 'en', 'en,zh', NULL, 2), (3, 'already', 'en', 'en,zh', 1, 1),
    (4, 'title-only', 'en', 'en,zh', NULL, 3), (5, 'title-only-blank-body', 'en', 'en', NULL, 4), (6, 'picture-only', 'en', 'en', NULL, 5)`)
  await run(`INSERT INTO biography_events_locales (title, summary, body, _locale, _parent_id, _status) VALUES
    ('Only a title', NULL, NULL, 'en', 4, 'published'), ('只有标题', '  ', NULL, 'zh', 4, 'published'),
    ('Blank body title', NULL, '${body('   ')}', 'en', 5, 'draft'),
    ('Picture', NULL, '${picture}', 'en', 6, 'draft'), ('插图', '插图说明。', '${picture}', 'zh', 6, 'draft')`)
  await run(`INSERT INTO biography_events_locales (title, summary, body, _locale, _parent_id, _status) VALUES
    ('Event', 'English summary.', '${body('English body.')}', 'en', 1, 'published'), ('事件', '中文摘要。', '${body('中文正文。')}', 'zh', 1, 'published'),
    ('Excerpt', 'Only summary.', NULL, 'en', 2, 'published'), ('节选', '只有摘要。', NULL, 'zh', 2, 'published'),
    ('Dup', 'Same text.', '${body('Same text.', 'More body.')}', 'en', 3, 'published'), ('重复', '同样的文字。', '${body('同样的文字。', '更多正文。')}', 'zh', 3, 'published')`)
  await run(`INSERT INTO _biography_events_v (id, parent_id, version_slug, version_base_locale, version_published_once, latest, created_at, updated_at, version_updated_at, version_created_at) VALUES
    (4, 4, 'title-only', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time}),
    (5, 5, 'title-only-blank-body', 'en', 'en', 1, ${time}, ${time}, ${time}, ${time}),
    (1, 1, 'merge-me', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time}),
    (2, 1, 'merge-me', 'en', 'en,zh', 1, '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', ${time}),
    (3, 3, 'already', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time})`)
  await run(`INSERT INTO _biography_events_v_locales (version_title, version_summary, version_body, _locale, _parent_id, version__status) VALUES
    ('Only a title', NULL, NULL, 'en', 4, 'published'), ('只有标题', '  ', NULL, 'zh', 4, 'published'),
    ('Blank body title', NULL, '${body('   ')}', 'en', 5, 'draft')`)
  await run(`INSERT INTO _biography_events_v_locales (version_title, version_summary, version_body, _locale, _parent_id, version__status) VALUES
    ('Event', 'Version summary.', '${body('Version body.')}', 'en', 1, 'published'), ('事件', '版本摘要。', '${body('版本正文。')}', 'zh', 1, 'published'),
    ('Draft', 'Draft summary.', '${body('Draft body.')}', 'en', 2, 'draft'), ('草稿', '草稿摘要。', '${body('草稿正文。')}', 'zh', 2, 'draft'),
    ('Dup', 'Same text.', '${body('Same text.', 'More body.')}', 'en', 3, 'published')`)
}

it('adds one additive migration to the snapshot chain: no retired column is dropped (DC-012)', () => {
  expect(position).toBe(migrations.length - 1)
  expect(migrations.filter(({ name }) => name.includes('hiy65'))).toHaveLength(1)

  type Snapshot = { id: string; prevId: string; tables: Record<string, { columns: Record<string, unknown> }> }
  const snapshot = (name: string) => JSON.parse(readFileSync(resolve(`src/migrations/${name}.json`), 'utf8')) as Snapshot
  const previous = snapshot('20270101_203132_hiy66_about_sections')
  const own = snapshot(migrationName)
  expect(own.prevId).toBe(previous.id)
  for (const [table, { columns: before }] of Object.entries(previous.tables)) {
    expect(Object.keys(own.tables[table].columns), table).toEqual(expect.arrayContaining(Object.keys(before)))
  }
  expect(Object.keys(own.tables.biography_events.columns)).toEqual(expect.arrayContaining(['type', 'body_backup', 'image_id', 'sort_order']))
  expect(Object.keys(own.tables.biography_events_locales.columns)).toContain('search_text')
  expect(Object.keys(own.tables._biography_events_v_locales.columns)).toContain('version_search_text')
})

const contents = async () => ({
  events: await rows('SELECT * FROM biography_events ORDER BY id'),
  locales: await rows('SELECT * FROM biography_events_locales ORDER BY id'),
  versions: await rows('SELECT * FROM _biography_events_v ORDER BY id'),
  versionLocales: await rows('SELECT * FROM _biography_events_v_locales ORDER BY id'),
  columns: [await columns('biography_events'), await columns('_biography_events_v'), await columns('biography_events_locales'), await columns('_biography_events_v_locales')],
})

it('merges summaries, and titles of events without a body, survives an edit lock and a failure half way', async () => {
  // 全部迁移先到位（应用配置与库结构一致），再靠记录簿技巧只重跑本迁移。
  await cms.db.migrate({ migrations: migrations.slice(0, position) })
  await seed()
  // 有人正开着某条生平事件的编辑页：库里有指向它的锁行。
  await run(`INSERT INTO payload_locked_documents (id, global_slug, updated_at, created_at) VALUES (1, NULL, ${time}, ${time})`)
  await run(`INSERT INTO payload_locked_documents_rels (parent_id, path, biography_events_id) VALUES (1, 'document', 1)`)
  const before = { events: await rows('SELECT id, slug, image_id, sort_order FROM biography_events ORDER BY id') }

  // 中途失败：最后一批历史草稿写到一半时出错。此前的加列与 live 更新必须一起回滚，修掉原因后原样重跑。
  const untouched = await contents()
  await run(`CREATE TRIGGER fail_half_way BEFORE UPDATE ON _biography_events_v_locales WHEN old._parent_id = 5 BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`)
  await expect(cms.db.migrate({ migrations: migrations.slice(0, position + 1) })).rejects.toThrow()
  expect(await contents()).toEqual(untouched)
  expect(await rows(`SELECT name FROM payload_migrations WHERE name = '${migrationName}'`)).toEqual([])
  await run('DROP TRIGGER fail_half_way')

  const info = vi.spyOn(cms.logger, 'info')
  await cms.db.migrate({ migrations: migrations.slice(0, position + 1) })
  const logged = info.mock.calls.flat().join('\n')
  expect(logged).toContain('6 biography events rows, 7 locale rows with a summary, 3 locale rows take their title, 5 records would merge')
  expect(logged).toContain('5 biography event versions rows, 5 locale rows with a summary, 3 locale rows take their title, 4 records would merge')

  // 摘要段在前接原正文；只有摘要的以摘要成文；开头已一致的没有翻倍。
  const textOf = async (id: number, locale: string) => {
    const found = (await rows(`SELECT body FROM biography_events_locales WHERE _parent_id = ${id} AND _locale = '${locale}'`))[0]
    return JSON.parse(String(found.body)).root.children.map((paragraph: { children: { text: string }[] }) => paragraph.children.map((child) => child.text).join('')).join('\n')
  }
  expect(await textOf(1, 'en')).toBe('English summary.\nEnglish body.')
  expect(await textOf(1, 'zh')).toBe('中文摘要。\n中文正文。')
  expect(await textOf(2, 'en')).toBe('Only summary.')
  expect(await textOf(3, 'en')).toBe('Same text.\nMore body.')
  expect(await textOf(3, 'zh')).toBe('同样的文字。\n更多正文。')

  // DC-007：没有正文也没有摘要的，标题并入正文（正式版与历史草稿）；只有插图的正文不算空，不动它。
  expect(await textOf(4, 'en')).toBe('Only a title')
  expect(await textOf(4, 'zh')).toBe('只有标题')
  expect(await textOf(5, 'en')).toBe('Blank body title')
  expect(String((await rows(`SELECT body FROM biography_events_locales WHERE _parent_id = 6 AND _locale = 'en'`))[0].body)).toBe(picture)
  // 只有插图的正文并入摘要时，插图留在摘要段之后。
  const captioned = JSON.parse(String((await rows(`SELECT body FROM biography_events_locales WHERE _parent_id = 6 AND _locale = 'zh'`))[0].body))
  expect(captioned.root.children.map((node: { type: string }) => node.type)).toEqual(['paragraph', 'upload'])
  const versionBodies = await rows(`SELECT _parent_id, _locale, version_body, version_search_text FROM _biography_events_v_locales WHERE _parent_id IN (4, 5) ORDER BY _parent_id, _locale`)
  expect(versionBodies.map((row) => [row._parent_id, row._locale, JSON.parse(String(row.version_body)).root.children[0].children[0].text, row.version_search_text]))
    .toEqual([[4, 'en', 'Only a title', 'Only a title'], [4, 'zh', '只有标题', '只有标题'], [5, 'en', 'Blank body title', 'Blank body title']])
  // 搜索文字列回填自并入后的正文。
  expect(await rows(`SELECT _locale, search_text FROM biography_events_locales WHERE _parent_id = 1 ORDER BY _locale`))
    .toEqual([{ _locale: 'en', search_text: 'English summary.\nEnglish body.' }, { _locale: 'zh', search_text: '中文摘要。\n中文正文。' }])
  // 锁行原样保留。
  expect(await rows('SELECT biography_events_id FROM payload_locked_documents_rels')).toEqual([{ biography_events_id: 1 }])
  await run('DELETE FROM payload_locked_documents')

  // 总监定案：存量记录全部归为 biography（类型列由 SQLite 默认值回填）。
  expect(await rows('SELECT type FROM biography_events ORDER BY id')).toEqual(Array(6).fill({ type: 'biography' }))
  expect(await rows('SELECT version_type FROM _biography_events_v ORDER BY id')).toEqual(Array(5).fill({ version_type: 'biography' }))

  // 原正文备份、原摘要保留、行未增删。
  const backup = JSON.parse(String((await rows(`SELECT body_backup FROM biography_events WHERE id = 1`))[0].body_backup))
  expect(backup.en.root.children[0].children[0].text).toBe('English body.')
  expect(backup.zh.root.children[0].children[0].text).toBe('中文正文。')
  expect((await rows(`SELECT summary FROM biography_events_locales WHERE _parent_id = 1 AND _locale = 'en'`))[0].summary).toBe('English summary.')
  // 退役的图片与排序原样保留（DC-012）。
  expect(await rows('SELECT id, slug, image_id, sort_order FROM biography_events ORDER BY id')).toEqual(before.events)
  expect(await rows('SELECT COUNT(*) AS n FROM biography_events_locales')).toEqual([{ n: 11 }])

  // 历史草稿同样合并。
  const versionText = String((await rows(`SELECT version_body FROM _biography_events_v_locales WHERE _parent_id = 1 AND _locale = 'en'`))[0].version_body)
  expect(JSON.parse(versionText).root.children[0].children[0].text).toBe('Version summary.')
  expect(JSON.parse(String((await rows(`SELECT version_body_backup FROM _biography_events_v WHERE id = 1`))[0].version_body_backup)).en.root.children[0].children[0].text).toBe('Version body.')
  expect(JSON.parse(String((await rows(`SELECT version_body FROM _biography_events_v_locales WHERE _parent_id = 3 AND _locale = 'en'`))[0].version_body)).root.children.map((paragraph: { children: { text: string }[] }) => paragraph.children.map((child) => child.text).join('')).join('\n')).toBe('Same text.\nMore body.')

  // 跑过再跑：已处理的记录带备份标记，不重复并入。
  await migrations[position].up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never)
  expect(await textOf(1, 'en')).toBe('English summary.\nEnglish body.')
  // 带备份标记的记录（人工标记/重跑保护）即使有新摘要也跳过合并。
  await run(`UPDATE _biography_events_v_locales SET version_summary = 'Changed later.' WHERE _parent_id = 3 AND _locale = 'en'`)
  await run(`UPDATE _biography_events_v SET version_body_backup = '{"en":{"root":{"type":"root"}}}' WHERE id = 3`)
  await migrations[position].up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never)
  expect(JSON.parse(String((await rows(`SELECT version_body FROM _biography_events_v_locales WHERE _parent_id = 3 AND _locale = 'en'`))[0].version_body)).root.children.map((paragraph: { children: { text: string }[] }) => paragraph.children.map((child) => child.text).join('')).join('\n')).toBe('Same text.\nMore body.')
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])

  // 迁移后的 API：无标题，发布条件是日期与正文；类型默认 biography（总监定案口径）。
  const created = await cms.create({ collection: 'biographyEvents', locale: 'zh', draft: true, data: { dateValue: '2001', datePrecision: 'year', body: plainTextBody(['新正文。']) } as never })
  expect(await rows(`SELECT type FROM biography_events WHERE id = ${created.id}`)).toEqual([{ type: 'biography' }])
  await cms.update({ collection: 'biographyEvents', id: created.id, locale: 'zh', data: { _status: 'published' } as never })
  expect((await cms.findByID({ collection: 'biographyEvents', id: created.id, locale: 'zh', draft: false }))._status).toBe('published')
  const noBody = await cms.create({ collection: 'biographyEvents', locale: 'en', draft: true, data: { dateValue: '2002', datePrecision: 'year' } as never })
  await expect(cms.update({ collection: 'biographyEvents', id: noBody.id, locale: 'en', data: { _status: 'published' } as never }))
    .rejects.toMatchObject({ data: { errors: [{ path: 'body' }] } })
  const brief = await cms.create({ collection: 'biographyEvents', locale: 'en', draft: true, data: { dateValue: '2003', datePrecision: 'year', type: 'brief', body: plainTextBody(['Brief body.']) } as never })
  expect(await rows(`SELECT type FROM biography_events WHERE id = ${brief.id}`)).toEqual([{ type: 'brief' }])

  // 后台列表搜索：按正文（两种语言）和年份都找得到；新存的正文随即可搜。
  const search = async (term: string) => (await cms.find({
    collection: 'biographyEvents', draft: true, locale: 'zh', depth: 0, sort: 'id',
    where: mergeListSearchAndWhere({ collectionConfig: cms.collections.biographyEvents.config, search: term }),
  })).docs.map((doc) => doc.id)
  const paired = await cms.create({ collection: 'biographyEvents', locale: 'zh', draft: true, data: { dateValue: '1957-03', datePrecision: 'month', body: plainTextBody(['迁居杭州。']), _other_body: plainTextBody(['Moved to Hangzhou.']) } as never })
  expect(await search('杭州')).toEqual([paired.id])
  expect(await search('Hangzhou')).toEqual([paired.id])
  expect(await search('1957')).toEqual([paired.id])
  expect(await search('nothing-like-this')).toEqual([])
  expect(await search('paragraph')).toEqual([])
  await cms.update({ collection: 'biographyEvents', id: paired.id, locale: 'zh', draft: true, data: { body: plainTextBody(['迁居苏州。']) } as never })
  expect(await search('苏州')).toEqual([paired.id])
  expect(await search('杭州')).toEqual([])
  expect(await search('Hangzhou')).toEqual([paired.id])
  // locale=all 传 body: null 时 Payload 保留原正文，搜索文字也不能被清空。
  await cms.update({ collection: 'biographyEvents', id: paired.id, locale: 'all' as never, draft: true, data: { body: null } as never })
  expect(await search('苏州')).toEqual([paired.id])
  expect(await search('Hangzhou')).toEqual([paired.id])

  // 回退＝快照恢复：有数据时 down 拒绝。
  await expect(migrations[position].down({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never))
    .rejects.toThrow(/restore the pre-migration snapshot/)
  expect(await textOf(1, 'en')).toBe('English summary.\nEnglish body.')
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

it('stops before any write when a row is corrupt or a locale is unknown (fail-closed)', async () => {
  await cms.db.migrate()
  // 一条损坏 JSON 的正文、一条未知语言：预检必须在任何写入之前整体拒绝。
  await run(`INSERT INTO biography_events (id, slug, base_locale, published_once) VALUES (21, 'corrupt', 'en', 'en')`)
  await run(`INSERT INTO biography_events_locales (title, summary, body, _locale, _parent_id, _status) VALUES
    ('Corrupt', 'Summary.', 'not json at all', 'en', 21, 'draft'), ('损坏', '摘要。', NULL, 'xx', 21, 'draft')`)
  await expect(migrations[position].up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never))
    .rejects.toThrow(/pre-flight|conflict|not valid JSON|unrecognized locale/i)
  // 什么都没写：新行没有备份标记，已迁移行的正文未被改动。
  expect((await rows(`SELECT body_backup FROM biography_events WHERE id = 21`))[0].body_backup).toBeNull()
  const intact = (await rows(`SELECT body FROM biography_events_locales WHERE _parent_id = 1 AND _locale = 'en'`))[0]
  expect(JSON.parse(String(intact.body)).root.children[0].children[0].text).toBe('English summary.')
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

function doc(...paragraphs: string[]) {
  return {
    root: {
      type: 'root', direction: null, format: '', indent: 0, version: 1,
      children: paragraphs.map((text) => ({
        type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
        children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
      })),
    },
  }
}
const body = (...paragraphs: string[]) => JSON.stringify(doc(...paragraphs))
const picture = JSON.stringify({ root: { type: 'root', direction: null, format: '', indent: 0, version: 1, children: [{ type: 'upload', version: 3, format: '', relationTo: 'media', value: 1, fields: {} }] } })

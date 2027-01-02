import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createLocalReq, type Migration, type Payload } from 'payload'
import sharp from 'sharp'
import { DELETE, GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { Publications } from '../../../src/collections/Editorial'
import { getArchive } from '../../../src/lib/content/archive'
import { sharedFields, textPaths } from '../../../src/lib/content/languages'
import { searchArchive } from '../../../src/lib/content/search'
import { mediaPaths, mediaReferenceReport } from '../../../src/lib/media/references'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('publication_gallery_body_merge'))
const migrationName = migrations[position]?.name ?? ''
const time = `'2026-01-01T00:00:00.000Z'`
const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

const doc = (...paragraphs: string[]) => ({
  root: {
    type: 'root', direction: null, format: '' as const, indent: 0, version: 1,
    children: paragraphs.map((text) => ({
      type: 'paragraph', version: 1, direction: null, format: '' as const, indent: 0,
      children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
    })),
  },
})

const imageOnlyDoc = (mediaId: number) => ({
  root: {
    type: 'root', direction: null, format: '', indent: 0, version: 1,
    children: [{ type: 'upload', version: 3, relationTo: 'media', value: mediaId, fields: null }],
  },
})

const bodyJson = (...paragraphs: string[]) => JSON.stringify(doc(...paragraphs))

describe('HIY-64 publication gallery/body merge (A17/A18/A19), snapshot integrity, privacy, HIY-16, and Media.beforeDelete', () => {
  let cms: Payload
  const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
  const rows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]
  const columns = async (table: string) =>
    (await rows(`PRAGMA table_info("${table}")`)).map((column) => String(column.name))

  async function api(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, token?: string, payload?: unknown) {
    const url = new URL(`/api${path}`, origin)
    const handler = { GET, POST, PATCH, DELETE }[method]
    const response = await handler(
      new Request(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          ...(token ? { Authorization: `JWT ${token}` } : {}),
        },
        ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
      }),
      { params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }) },
    )
    return { status: response.status, json: await response.json() }
  }

  async function makeImage(name: string) {
    const data = await sharp({ create: { width: 48, height: 36, channels: 3, background: '#687' } }).png().toBuffer()
    return cms.create({
      collection: 'media',
      locale: 'en',
      data: { alt: name },
      file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length },
    })
  }

  beforeAll(async () => { cms = await getPayloadClient() })
  afterAll(async () => { await cms?.destroy() })

  it('links 22nd migration snapshot prevId to the HIY-61 baseline with strictly 4 added columns across 64 tables', () => {
    expect(migrations).toHaveLength(24)
    // HIY-66 A26 (#23) and HIY-65 (#24) append after this migration; this one stays at its own position.
    expect(position).toBe(migrations.length - 3)
    expect(migrations[position + 1]?.name).toBe('20270101_203132_hiy66_about_sections')
    expect(migrationName > '20270101_011923_artwork_body_merge').toBe(true)

    const base = JSON.parse(readFileSync(resolve('src/migrations/20270101_011923_artwork_body_merge.json'), 'utf8')) as {
      id: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown> }>
    }
    const next = JSON.parse(readFileSync(resolve(`src/migrations/${migrationName}.json`), 'utf8')) as {
      id: string
      prevId: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown> }>
    }

    expect(base.id).toBe('2bbf64da-bff6-4372-bf2e-a2e71ec9fa55')
    expect(next.prevId).toBe(base.id)
    expect(Object.keys(base.tables)).toHaveLength(64)
    expect(Object.keys(next.tables)).toHaveLength(64)

    const changedTables = Object.keys(base.tables)
      .filter((table) => JSON.stringify(base.tables[table]) !== JSON.stringify(next.tables[table]))
      .sort()
    expect(changedTables).toEqual(['_publications_v_locales', 'publications_locales'])

    for (const [table, expected] of [
      ['publications_locales', ['body_backup', 'search_text']],
      ['_publications_v_locales', ['version_body_backup', 'version_search_text']],
    ] as const) {
      const addedCols = Object.keys(next.tables[table].columns).filter((c) => !(c in base.tables[table].columns)).sort()
      const removedCols = Object.keys(base.tables[table].columns).filter((c) => !(c in next.tables[table].columns))
      const addedIdx = Object.keys(next.tables[table].indexes).filter((i) => !(i in base.tables[table].indexes))
      const removedIdx = Object.keys(base.tables[table].indexes).filter((i) => !(i in next.tables[table].indexes))
      expect(addedCols).toEqual([...expected])
      expect(removedCols).toEqual([])
      expect(addedIdx).toEqual([])
      expect(removedIdx).toEqual([])
    }
  })

  it('fails closed before any write on conflicts, image-only body, invalid JSON, invalid locale, unrecognized gallerySection, or back-cover disputes; migrates dual-state rows idempotently; guards rollback', async () => {
    await cms.db.migrate({ migrations: migrations.slice(0, position) })
    expect(await columns('publications_locales')).not.toContain('body_backup')
    expect(await columns('publications_locales')).not.toContain('search_text')
    expect(await columns('_publications_v_locales')).not.toContain('version_body_backup')
    expect(await columns('_publications_v_locales')).not.toContain('version_search_text')

    // 媒体 101–110：gallerySection 覆盖白名单全部分支（双语行、仅 EN 行、仅 ZH 行、未识别、第二张封底）。
    await run(`INSERT INTO media (id, created_at, updated_at) VALUES
      (101, ${time}, ${time}), (102, ${time}, ${time}), (103, ${time}, ${time}), (104, ${time}, ${time}),
      (105, ${time}, ${time}), (106, ${time}, ${time}), (107, ${time}, ${time}), (108, ${time}, ${time}),
      (109, ${time}, ${time}), (110, ${time}, ${time})`)
    await run(`INSERT INTO media_locales (id, _parent_id, _locale, alt, gallery_section) VALUES
      (1, 101, 'en', 'm101', 'Unfold'), (2, 101, 'zh', 'm101', '展开'),
      (3, 102, 'zh', 'm102', '展开状态'),
      (4, 103, 'en', 'm103', 'Contents'),
      (5, 104, 'zh', 'm104', '内页'),
      (6, 105, 'en', 'm105', 'Inside pages'),
      (7, 106, 'zh', 'm106', '末页'),
      (8, 107, 'en', 'm107', 'Publication Information'),
      (9, 108, 'zh', 'm108', '封底'), (10, 108, 'en', 'm108', 'Back Cover'),
      (11, 109, 'en', 'm109', 'mystery'),
      (12, 110, 'zh', 'm110', '封底')`)
    await run(`INSERT INTO publications (id, slug, created_at, updated_at) VALUES
      (1, 'pub-clean', ${time}, ${time}), (2, 'pub-bad-section', ${time}, ${time}),
      (3, 'pub-two-covers', ${time}, ${time}), (4, 'pub-occupied', ${time}, ${time}),
      (5, 'pub-v1-draft', ${time}, ${time}), (6, 'pub-bad-json', ${time}, ${time}),
      (7, 'pub-bad-locale', ${time}, ${time})`)
    // v1 单语种版本行：pub 5 只有 EN 行，没有任何 ZH 行（live 与 draft 皆然）。
    await run(`INSERT INTO publications_locales (id, title, summary, body, _locale, _parent_id, _status) VALUES
      (1, 'Clean EN', 'Catalogue intro EN.', NULL, 'en', 1, 'published'),
      (2, '图录', '相同开头', '${bodyJson('前缀 相同 开头 后缀')}', 'zh', 1, 'published'),
      (3, 'Bad Section', 'Different summary.', '${bodyJson('Unrelated body text.')}', 'en', 2, 'draft'),
      (4, 'V1 Draft', 'V1 EN summary.', NULL, 'en', 5, 'draft'),
      (5, 'Bad JSON', 'Sum.', '{not-json', 'en', 6, 'draft'),
      (6, 'Bad Locale', NULL, NULL, 'fr', 7, 'draft')`)
    await run(`INSERT INTO publications_rels (id, parent_id, path, media_id, "order") VALUES
      (1, 1, 'gallery', 101, 0), (2, 1, 'gallery', 102, 1), (3, 1, 'gallery', 103, 2),
      (4, 1, 'gallery', 104, 3), (5, 1, 'gallery', 105, 4), (6, 1, 'gallery', 106, 5),
      (7, 1, 'gallery', 107, 6), (8, 1, 'gallery', 108, 7),
      (9, 2, 'gallery', 109, 0),
      (10, 3, 'gallery', 108, 0), (11, 3, 'gallery', 110, 1),
      (12, 4, 'gallery', 108, 0),
      (13, 5, 'gallery', 103, 0)`)
    await run(`UPDATE publications SET back_cover_id = 101 WHERE id = 4`)
    await run(`INSERT INTO _publications_v (id, parent_id, version_slug, latest, created_at, updated_at) VALUES
      (1, 1, 'pub-clean', 1, ${time}, ${time}),
      (2, 5, 'pub-v1-draft', 1, ${time}, ${time})`)
    await run(`INSERT INTO _publications_v_locales (id, version_title, version_summary, version_body, _locale, _parent_id, version__status) VALUES
      (1, 'Draft Clean EN', 'Draft EN sum.', NULL, 'en', 1, 'draft'),
      (2, 'Draft 图录', NULL, '${bodyJson('Draft body only.')}', 'zh', 1, 'draft'),
      (3, 'V1 Draft EN Only', 'V1 draft summary.', NULL, 'en', 2, 'draft')`)
    await run(`INSERT INTO _publications_v_rels (id, parent_id, path, media_id, "order") VALUES
      (1, 1, 'gallery', 101, 0), (2, 1, 'gallery', 102, 1), (3, 1, 'gallery', 103, 2),
      (4, 1, 'gallery', 104, 3), (5, 1, 'gallery', 105, 4), (6, 1, 'gallery', 106, 5),
      (7, 1, 'gallery', 107, 6), (8, 1, 'gallery', 108, 7),
      (9, 2, 'gallery', 103, 0)`)

    const snapshotBefore = {
      live: await rows('SELECT id, body, summary, _status FROM publications_locales ORDER BY id'),
      draft: await rows('SELECT id, version_body, version_summary, version__status FROM _publications_v_locales ORDER BY id'),
      rels: await rows('SELECT * FROM publications_rels ORDER BY id'),
      draftRels: await rows('SELECT * FROM _publications_v_rels ORDER BY id'),
      docs: await rows('SELECT id, back_cover_id FROM publications ORDER BY id'),
      versions: await rows('SELECT id, version_back_cover_id FROM _publications_v ORDER BY id'),
    }

    // Preflight MUST fail closed before adding any columns, inserting any rels, or touching back covers.
    // Call up() directly because Payload's cms.db.migrate() catches errors and calls process.exit(1).
    const upArgs = { db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never
    const conflictErr = await migrations[position].up(upArgs).catch((err: unknown) => err)
    const conflictText = String(conflictErr)
    expect(conflictText).toContain('preflight stopped before any write')
    expect(conflictText).toContain('publications_locales row id=3')
    expect(conflictText).toContain('publications_locales row id=5')
    expect(conflictText).toContain('publications_locales row id=6')
    expect(conflictText).toContain('publications_rels publication id=2 media #109')
    expect(conflictText).toContain('publications_rels publication id=3: 2 back-cover images')
    expect(conflictText).toContain('publications_rels publication id=4: divergent migration state')
    expect(await columns('publications_locales')).not.toContain('body_backup')
    expect(await columns('publications_locales')).not.toContain('search_text')
    expect(await rows('SELECT * FROM publications_rels ORDER BY id')).toEqual(snapshotBefore.rels)
    expect(await rows('SELECT * FROM _publications_v_rels ORDER BY id')).toEqual(snapshotBefore.draftRels)
    expect(await rows('SELECT id, back_cover_id FROM publications ORDER BY id')).toEqual(snapshotBefore.docs)
    expect(await rows('SELECT id, version_back_cover_id FROM _publications_v ORDER BY id')).toEqual(snapshotBefore.versions)

    // 裁决冲突数据（模拟人工清单处理）：未识别区块改认目录、摘要改为已包含、坏 JSON 清空、非法语种行删除、
    // 第二张封底改认内页、已占用封底的出版物移除 gallery 行。
    await run(`UPDATE media_locales SET gallery_section = '目录' WHERE _parent_id = 109 AND _locale = 'en'`)
    await run(`UPDATE publications_locales SET summary = 'Unrelated body text.' WHERE id = 3`)
    await run(`UPDATE publications_locales SET body = NULL WHERE id = 5`)
    await run(`DELETE FROM publications_locales WHERE id = 6`)
    await run(`UPDATE media_locales SET gallery_section = '内页' WHERE _parent_id = 110 AND _locale = 'zh'`)
    await run(`DELETE FROM publications_rels WHERE parent_id = 4`)
    const snapshotResolved = {
      rels: await rows('SELECT * FROM publications_rels ORDER BY id'),
      draftRels: await rows('SELECT * FROM _publications_v_rels ORDER BY id'),
    }

    // Inject a mid-write trigger failure to prove full transactional rollback (schema + data + rels).
    await run(`CREATE TRIGGER fail_publication_merge BEFORE UPDATE ON publications_locales BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
    try {
      const injectedErr = await migrations[position].up(upArgs).catch((err: unknown) => err)
      expect(injectedErr).toBeInstanceOf(Error)
      const cause = (injectedErr as { cause?: unknown }).cause
      expect(`${String(injectedErr)}\n${String(cause ?? '')}`).toContain('injected failure')
      expect(await columns('publications_locales')).not.toContain('body_backup')
      expect(await rows('SELECT * FROM publications_rels ORDER BY id')).toEqual(snapshotResolved.rels)
      expect(await rows('SELECT * FROM _publications_v_rels ORDER BY id')).toEqual(snapshotResolved.draftRels)
    } finally {
      await run(`DROP TRIGGER IF EXISTS fail_publication_merge`)
    }

    // Run the real migration.
    const info = vi.spyOn(cms.logger, 'info')
    await cms.db.migrate()
    const logged = info.mock.calls.flat().join('\n')
    expect(logged).toContain('publication body merge precheck: 5 publications_locales rows, 3 summary-only, 2 body-contains-summary, 0 already marked.')
    expect(logged).toContain('publication body merge precheck: 3 _publications_v_locales rows, 2 summary-only, 0 body-contains-summary, 0 already marked.')
    expect(logged).toContain('publication gallery precheck: 12 publications_rels rows across 4 parent(s), 12 mapped, 0 already migrated parent(s).')
    expect(logged).toContain('publication gallery precheck: 9 _publications_v_rels rows across 2 parent(s), 9 mapped, 0 already migrated parent(s).')

    const liveRowsById = Object.fromEntries((await rows('SELECT * FROM publications_locales ORDER BY id')).map((r) => [Number(r.id), r]))
    // Summary-only: body populated, backup stored, search_text backfilled, summary and _status untouched.
    expect(JSON.parse(String(liveRowsById[1].body)).root.children[0].children[0].text).toBe('Catalogue intro EN.')
    expect(JSON.parse(String(liveRowsById[1].body_backup))).toEqual({ originalBody: null, rule: 'summary-only' })
    expect(liveRowsById[1].search_text).toBe('Catalogue intro EN.')
    expect(liveRowsById[1].summary).toBe('Catalogue intro EN.')
    expect(liveRowsById[1]._status).toBe('published')
    // v1 单语种行：只有 EN 行被处理，不假设 ZH 行存在。
    expect(JSON.parse(String(liveRowsById[4].body)).root.children[0].children[0].text).toBe('V1 EN summary.')
    expect(liveRowsById[4].search_text).toBe('V1 EN summary.')
    expect(liveRowsById[4]._status).toBe('draft')
    // Body-contains-summary: body untouched, backup stored.
    expect(liveRowsById[2].search_text).toBe('前缀 相同 开头 后缀')
    expect(JSON.parse(String(liveRowsById[2].body_backup)).rule).toBe('body-contains-summary')
    expect(liveRowsById[3].search_text).toBe('Unrelated body text.')
    expect(JSON.parse(String(liveRowsById[3].body_backup)).rule).toBe('body-contains-summary')
    // No-summary rows (id 5 lost its body): body_backup NULL, search_text backfilled from summary-only rule instead.
    expect(JSON.parse(String(liveRowsById[5].body)).root.children[0].children[0].text).toBe('Sum.')

    // Draft table migrated identically without altering version__status; v1 draft has ONLY the EN row.
    const draftRowsById = Object.fromEntries((await rows('SELECT * FROM _publications_v_locales ORDER BY id')).map((r) => [Number(r.id), r]))
    expect(JSON.parse(String(draftRowsById[1].version_body)).root.children[0].children[0].text).toBe('Draft EN sum.')
    expect(JSON.parse(String(draftRowsById[1].version_body_backup)).rule).toBe('summary-only')
    expect(draftRowsById[1].version_search_text).toBe('Draft EN sum.')
    expect(draftRowsById[1].version__status).toBe('draft')
    expect(draftRowsById[2].version_body_backup).toBeNull()
    expect(draftRowsById[2].version_search_text).toBe('Draft body only.')
    expect(draftRowsById[3].version_search_text).toBe('V1 draft summary.')
    expect(draftRowsById[3].version__status).toBe('draft')
    expect((await rows(`SELECT _locale FROM _publications_v_locales WHERE _parent_id = 2`)).map((r) => r._locale)).toEqual(['en'])

    // A19 live rels: fixed subheading paths with per-section ordering; old gallery rows retained; back cover migrated.
    const relsOf = async (parent: number, table = 'publications_rels') =>
      (await rows(`SELECT path, media_id, "order" FROM "${table}" WHERE parent_id = ${parent} AND path != 'gallery' ORDER BY path, "order"`))
        .map((r) => [`${r.path}#${r.media_id}`, Number(r.order)])
    expect(await relsOf(1)).toEqual([
      ['contentsImages#103', 0],
      ['insidePagesImages#104', 0], ['insidePagesImages#105', 1],
      ['publicationInfoImages#106', 0], ['publicationInfoImages#107', 1],
      ['unfoldImages#101', 0], ['unfoldImages#102', 1],
    ])
    expect(await rows(`SELECT COUNT(*) AS total FROM publications_rels WHERE parent_id = 1 AND path = 'gallery'`))
      .toEqual([{ total: 8 }])
    expect(await rows('SELECT id, back_cover_id FROM publications ORDER BY id'))
      .toEqual([
        { id: 1, back_cover_id: 108 }, { id: 2, back_cover_id: null }, { id: 3, back_cover_id: 108 },
        { id: 4, back_cover_id: 101 }, { id: 5, back_cover_id: null }, { id: 6, back_cover_id: null },
        { id: 7, back_cover_id: null },
      ])
    expect(await relsOf(2)).toEqual([['contentsImages#109', 0]])
    expect(await relsOf(3)).toEqual([['insidePagesImages#110', 0]])
    expect(await relsOf(5)).toEqual([['contentsImages#103', 0]])

    // A19 draft rels and version back covers mirror the live mapping.
    expect(await relsOf(1, '_publications_v_rels')).toEqual([
      ['contentsImages#103', 0],
      ['insidePagesImages#104', 0], ['insidePagesImages#105', 1],
      ['publicationInfoImages#106', 0], ['publicationInfoImages#107', 1],
      ['unfoldImages#101', 0], ['unfoldImages#102', 1],
    ])
    expect(await relsOf(2, '_publications_v_rels')).toEqual([['contentsImages#103', 0]])
    expect(await rows('SELECT id, version_back_cover_id FROM _publications_v ORDER BY id'))
      .toEqual([{ id: 1, version_back_cover_id: 108 }, { id: 2, version_back_cover_id: null }])

    // Idempotent re-run: even after body changes on an already-marked row, up() skips without conflict or duplication.
    await run(`UPDATE publications_locales SET body = '${bodyJson('Edited after merge.')}' WHERE id = 1`)
    info.mockClear()
    await migrations[position].up(upArgs)
    const relogged = info.mock.calls.flat().join('\n')
    expect(relogged).toContain('2 already migrated parent(s).')
    expect(await rows(`SELECT path, media_id FROM publications_rels WHERE parent_id = 1 AND path != 'gallery'`)).toHaveLength(7)
    expect((await rows('SELECT body FROM publications_locales WHERE id = 1'))[0].body).toBe(bodyJson('Edited after merge.'))

    // down() refuses rollback while live OR draft backups exist.
    await expect(migrations[position].down(upArgs)).rejects.toThrow(/restore the pre-migration snapshot/)
    await run(`UPDATE publications_locales SET body_backup = NULL`)
    await expect(migrations[position].down(upArgs)).rejects.toThrow(/_publications_v_locales rows hold a body backup/)
    // Refuses while migrated section images remain.
    await run(`UPDATE _publications_v_locales SET version_body_backup = NULL`)
    await expect(migrations[position].down(upArgs)).rejects.toThrow(/publications_rels rows hold migrated section images/)
    // Refuses while migrated back covers remain.
    await run(`DELETE FROM publications_rels WHERE path IN ('unfoldImages', 'contentsImages', 'insidePagesImages', 'publicationInfoImages')`)
    await run(`DELETE FROM _publications_v_rels WHERE path IN ('unfoldImages', 'contentsImages', 'insidePagesImages', 'publicationInfoImages')`)
    await expect(migrations[position].down(upArgs)).rejects.toThrow(/publications rows hold a migrated back cover/)
    await run(`UPDATE publications SET back_cover_id = NULL WHERE id IN (1, 3)`)
    // Publication id 4 kept a pre-existing back cover (never migrated): down() still refuses on it.
    await expect(migrations[position].down(upArgs)).rejects.toThrow(/1 publications rows hold a migrated back cover/)
    await run(`UPDATE publications SET back_cover_id = NULL`)
    // The migrated draft back cover still guards rollback.
    await expect(migrations[position].down(upArgs)).rejects.toThrow(/_publications_v rows hold a migrated back cover/)
    await run(`UPDATE _publications_v SET version_back_cover_id = NULL`)

    // With every migration artifact cleared, down() drops all 4 columns cleanly and re-up restores them.
    // Restore row 1's body to contain its summary so the re-run preflight stays conflict-free.
    await run(`UPDATE publications_locales SET body = '${bodyJson('Catalogue intro EN.')}' WHERE id = 1`)
    await cms.db.migrateDown()
    expect(await columns('publications_locales')).not.toContain('body_backup')
    expect(await columns('publications_locales')).not.toContain('search_text')
    expect(await columns('_publications_v_locales')).not.toContain('version_body_backup')
    expect(await columns('_publications_v_locales')).not.toContain('version_search_text')
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    await cms.db.migrate()
    expect(await columns('publications_locales')).toContain('body_backup')
    expect(await columns('publications_locales')).toContain('search_text')
    expect(await columns('_publications_v_locales')).toContain('version_body_backup')
    expect(await columns('_publications_v_locales')).toContain('version_search_text')
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  })

  it('treats a back cover already pointing into the gallery as a fail-closed conflict (P1), migrates once resolved, and stays idempotent', async () => {
    await cms.db.migrate()
    // P1 回归（评审 r5117887051）：back_cover_id 已指向 gallery 内那张封底图时，旧幂等口径会误判
    // 「已迁移」整本跳过，展开图/目录/内页/出版信息图上线后从前台消失。新口径为核齐：任何部分迁移/
    // 发散状态一律写前停止列清单；全部 section 关系与封底列核齐才算已迁移（幂等）。
    const time = `'2026-01-01T00:00:00.000Z'`
    await run(`INSERT INTO publications (id, slug, created_at, updated_at, back_cover_id) VALUES
      (8, 'p1-preset-cover', ${time}, ${time}, 108),
      (9, 'p1-foreign-cover', ${time}, ${time}, 110)`)
    await run(`INSERT INTO publications_locales (id, title, _locale, _parent_id, _status) VALUES
      (100, 'P1 Preset Cover', 'en', 8, 'draft'),
      (101, 'P1 Foreign Cover', 'en', 9, 'draft')`)
    await run(`INSERT INTO publications_rels (id, parent_id, path, media_id, "order") VALUES
      (100, 8, 'gallery', 101, 0), (101, 8, 'gallery', 103, 1), (102, 8, 'gallery', 108, 2),
      (103, 9, 'gallery', 101, 0)`)
    await run(`INSERT INTO _publications_v (id, parent_id, version_slug, latest, created_at, updated_at, version_back_cover_id) VALUES
      (20, 8, 'p1-preset-cover', 1, ${time}, ${time}, 108)`)
    await run(`INSERT INTO _publications_v_locales (id, version_title, _locale, _parent_id, version__status) VALUES
      (100, 'P1 Preset Cover Draft', 'en', 20, 'draft')`)
    await run(`INSERT INTO _publications_v_rels (id, parent_id, path, media_id, "order") VALUES
      (100, 20, 'gallery', 101, 0), (101, 20, 'gallery', 103, 1), (102, 20, 'gallery', 108, 2)`)

    const upArgs = { db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never
    const conflictErr = await migrations[position].up(upArgs).catch((err: unknown) => err)
    const conflictText = String(conflictErr)
    expect(conflictText).toContain('preflight stopped before any write')
    expect(conflictText).toContain('publications_rels publication id=8: divergent migration state')
    expect(conflictText).toContain('_publications_v_rels version id=20: divergent migration state')
    expect(conflictText).toContain('publications_rels publication id=9: divergent migration state')
    // 写前停止：两个出版物都没有产生任何 section 关系行。
    expect(await rows(`SELECT COUNT(*) AS total FROM publications_rels WHERE parent_id IN (8, 9) AND path != 'gallery'`))
      .toEqual([{ total: 0 }])
    expect(await rows(`SELECT COUNT(*) AS total FROM _publications_v_rels WHERE parent_id = 20 AND path != 'gallery'`))
      .toEqual([{ total: 0 }])

    // 人工裁决：清掉占用的封底列（保留 gallery 数据），迁移即可正常核齐写入。
    await run(`UPDATE publications SET back_cover_id = NULL WHERE id IN (8, 9)`)
    await run(`UPDATE _publications_v SET version_back_cover_id = NULL WHERE id = 20`)
    await migrations[position].up(upArgs)
    const relsOf = async (parent: number, table = 'publications_rels') =>
      (await rows(`SELECT path, media_id, "order" FROM "${table}" WHERE parent_id = ${parent} AND path != 'gallery' ORDER BY path, "order"`))
        .map((r) => [`${r.path}#${r.media_id}`, Number(r.order)])
    expect(await relsOf(8)).toEqual([['contentsImages#103', 0], ['unfoldImages#101', 0]])
    expect(await relsOf(9)).toEqual([['unfoldImages#101', 0]])
    expect(await relsOf(20, '_publications_v_rels')).toEqual([['contentsImages#103', 0], ['unfoldImages#101', 0]])
    expect(await rows(`SELECT id, back_cover_id FROM publications WHERE id IN (8, 9) ORDER BY id`))
      .toEqual([{ id: 8, back_cover_id: 108 }, { id: 9, back_cover_id: null }])
    expect(await rows(`SELECT id, version_back_cover_id FROM _publications_v WHERE id = 20`))
      .toEqual([{ id: 20, version_back_cover_id: 108 }])

    // 核齐幂等：再次 up() 全部判为已迁移，不重复插入。
    const info = vi.spyOn(cms.logger, 'info')
    await migrations[position].up(upArgs)
    const logged = info.mock.calls.flat().join('\n')
    expect(logged).toContain('6 already migrated parent(s).')
    expect(logged).toContain('2 already migrated parent(s).')
    expect(await relsOf(8)).toHaveLength(2)
    expect(await relsOf(9)).toHaveLength(1)

    // 迁移后编辑导致发散（展开图被换成另一张）时，re-up 同样 fail-closed 而不是悄悄跳过。
    await run(`UPDATE publications_rels SET media_id = 103 WHERE parent_id = 9 AND path = 'unfoldImages'`)
    const driftErr = await migrations[position].up(upArgs).catch((err: unknown) => err)
    expect(String(driftErr)).toContain('publications_rels publication id=9: divergent migration state')
    await run(`UPDATE publications_rels SET media_id = 101 WHERE parent_id = 9 AND path = 'unfoldImages'`)
    await migrations[position].up(upArgs)
    expect(await relsOf(9)).toEqual([['unfoldImages#101', 0]])
  })

  it('maintains localized searchText, keeps body optional, blocks draft/private leaks, renders fixed subheadings, and guards media in the new fields', async () => {
    await cms.db.migrate()
    // Field metadata: summary retired via NoField (still in textPaths!), new upload fields + body covered by mediaPaths,
    // HIY-16 descriptions on the four fixed-subheading image fields.
    expect(textPaths(Publications.fields)).toContain('summary')
    const flattenedNames = Publications.fields.flatMap((field) => 'name' in field ? [field.name] : [])
    expect(flattenedNames).not.toContain('_other_summary')
    expect(sharedFields(Publications.fields).map(({ path }) => path)).toContain('gallery')
    expect(mediaPaths(Publications.fields)).toEqual([
      { path: 'cover', rich: false, localized: false },
      { path: 'unfoldImages', rich: false, localized: false },
      { path: 'contentsImages', rich: false, localized: false },
      { path: 'insidePagesImages', rich: false, localized: false },
      { path: 'publicationInfoImages', rich: false, localized: false },
      { path: 'backCover', rich: false, localized: false },
      { path: 'body', rich: true, localized: true },
      { path: 'gallery', rich: false, localized: false },
      { path: 'seo.image', rich: false, localized: false },
    ])
    for (const name of ['unfoldImages', 'contentsImages', 'insidePagesImages', 'publicationInfoImages', 'backCover']) {
      const field = Publications.fields.find((item) => 'name' in item && item.name === name) as { admin?: { description?: unknown } }
      expect(field?.admin?.description).toEqual({
        en: 'Shown on the publication page under its fixed subheading; an empty section stays hidden.',
        zh: '显示在出版物详情页对应固定小标题下；留空则前台隐藏该区块。',
      })
    }

    const plate = await makeImage('runtime-cover')
    const spread = await makeImage('runtime-spread')
    const page = await makeImage('runtime-page')
    const back = await makeImage('runtime-back')
    const admin = await createAndLoginMfaUser(cms, { email: 'a19-admin@example.test', password: 'test-local-password-a19', role: 'admin' })
    const editor = await createAndLoginMfaUser(cms, {
      email: 'a19-editor@example.test', password: 'test-local-password-a19', role: 'editor', assignedCollections: ['publications'],
    })

    // 1. Body is OPTIONAL on publish (only the title is required).
    const noBodyPub = await cms.create({
      collection: 'publications', draft: true, locale: 'en',
      data: { slug: 'optional-body-pub', title: 'Optional Body Pub' },
    })
    await expect(cms.update({ collection: 'publications', id: noBodyPub.id, locale: 'en', data: { _status: 'published' } })).resolves.toBeTruthy()
    expect((await rows(`SELECT search_text FROM publications_locales WHERE _parent_id = ${noBodyPub.id} AND _locale = 'en'`))[0].search_text).toBe('')

    // 2. Client-supplied searchText / bodyBackup is ignored; searchText tracks body per locale; read: () => false hides them.
    const createRes = await api('POST', '/publications?draft=true&locale=zh', editor.token, {
      slug: 'search-isolation-pub',
      title: '隔离测试图录',
      body: doc('公开中文图录简介针词'),
      searchText: 'FORGED_CLIENT_SEARCH',
      bodyBackup: { forged: true },
    })
    expect(createRes.status).toBe(201)
    const pubId = Number(createRes.json.doc.id)
    expect('searchText' in createRes.json.doc).toBe(false)
    expect('bodyBackup' in createRes.json.doc).toBe(false)

    await cms.update({
      collection: 'publications', id: pubId, draft: true, locale: 'en',
      data: { title: 'Isolation Pub', body: doc('SECRET_EN_DRAFT_NEEDLE') },
    })
    // Publish ZH only: EN draft body MUST NOT leak into ZH searchText or public search.
    await cms.update({ collection: 'publications', id: pubId, locale: 'zh', data: { _status: 'published' } })
    expect((await rows(`SELECT search_text FROM publications_locales WHERE _parent_id = ${pubId} AND _locale = 'zh'`))[0].search_text).toBe('公开中文图录简介针词')
    expect((await searchArchive('zh', 'FORGED_CLIENT_SEARCH', 1)).totalDocs).toBe(0)
    expect((await searchArchive('zh', 'SECRET_EN_DRAFT_NEEDLE', 1)).totalDocs).toBe(0)
    expect((await searchArchive('en', 'SECRET_EN_DRAFT_NEEDLE', 1)).totalDocs).toBe(0)
    expect((await searchArchive('zh', '公开中文图录简介针词', 1)).docs).toMatchObject([
      { type: 'publication', slug: 'search-isolation-pub', summary: '公开中文图录简介针词' },
    ])

    // Private columns hidden from anonymous, editor, and admin REST reads.
    for (const token of [undefined, editor.token, admin.token]) {
      const readRes = await api('GET', `/publications/${pubId}?locale=zh`, token)
      expect(readRes.status).toBe(200)
      expect('searchText' in readRes.json).toBe(false)
      expect('bodyBackup' in readRes.json).toBe(false)
    }

    // Publish EN v1, then save draft EN v2 -> public search matches v1, NEVER v2.
    await cms.update({ collection: 'publications', id: pubId, locale: 'en', data: { body: doc('PUBLIC_EN_V1_NEEDLE'), _status: 'published' } })
    await cms.update({ collection: 'publications', id: pubId, locale: 'en', draft: true, data: { body: doc('SECRET_EN_V2_NEEDLE') } })
    expect((await searchArchive('en', 'PUBLIC_EN_V1_NEEDLE', 1)).docs).toMatchObject([
      { type: 'publication', slug: 'search-isolation-pub', summary: 'PUBLIC_EN_V1_NEEDLE' },
    ])
    expect((await searchArchive('en', 'SECRET_EN_V2_NEEDLE', 1)).totalDocs).toBe(0)

    // Bulk update without body preserves live search_text and never pulls draft body.
    await cms.update({ collection: 'publications', where: { id: { equals: pubId } }, locale: 'en', draft: false, data: { isbn: '9780000000001' } })
    expect((await rows(`SELECT search_text FROM publications_locales WHERE _parent_id = ${pubId} AND _locale = 'en'`))[0].search_text).toBe('PUBLIC_EN_V1_NEEDLE')

    // Unpublish EN -> removed from public search immediately.
    await cms.update({ collection: 'publications', id: pubId, locale: 'en', data: { _status: 'draft' } })
    expect((await searchArchive('en', 'PUBLIC_EN_V1_NEEDLE', 1)).totalDocs).toBe(0)

    // locale: 'all' draft update writes per-locale search_text cleanly.
    await cms.update({
      collection: 'publications', id: pubId, draft: true, locale: 'all' as never,
      data: { body: { en: doc('ALL_EN_BODY'), zh: doc('ALL_ZH_BODY') } } as never,
    })
    const draftLocaleSearch = await rows(`SELECT _locale, version_search_text FROM _publications_v_locales WHERE _parent_id = (SELECT id FROM _publications_v WHERE parent_id = ${pubId} AND latest = 1 ORDER BY id DESC LIMIT 1) ORDER BY _locale`)
    expect(draftLocaleSearch).toEqual([
      { _locale: 'en', version_search_text: 'ALL_EN_BODY' },
      { _locale: 'zh', version_search_text: 'ALL_ZH_BODY' },
    ])

    // Clearing body clears search_text.
    await cms.update({ collection: 'publications', id: pubId, draft: true, locale: 'en', data: { body: null } })
    const afterClear = await rows(`SELECT version_search_text FROM _publications_v_locales WHERE _parent_id = (SELECT id FROM _publications_v WHERE parent_id = ${pubId} AND latest = 1 ORDER BY id DESC LIMIT 1) AND _locale = 'en'`)
    expect(afterClear).toEqual([{ version_search_text: '' }])

    // 3. A19: frontend archive reads the six fixed subheadings; empty sections stay hidden; contents text sits with its images.
    const sectioned = await cms.create({
      collection: 'publications', draft: true, locale: 'en',
      data: {
        slug: 'sectioned-catalogue', title: 'Sectioned Catalogue',
        cover: plate.id, unfoldImages: [spread.id], insidePagesImages: [page.id], backCover: back.id,
        contentsText: 'Plate list', bibliography: 'Refs',
      },
    })
    await cms.update({ collection: 'publications', id: sectioned.id, draft: true, locale: 'zh', data: { title: '分区块图录' } })
    await cms.update({ collection: 'publications', id: sectioned.id, publishAllLocales: true, data: { _status: 'published' } })
    const enEntry = (await getArchive('en')).entries.find((entry) => entry.slug === 'sectioned-catalogue')
    expect(enEntry?.images.map((image) => image.section ?? 'lead')).toEqual(['lead', 'Unfold', 'Inside pages', 'Back Cover'])
    expect(enEntry?.contents).toBe('Plate list')
    const zhEntry = (await getArchive('zh')).entries.find((entry) => entry.slug === 'sectioned-catalogue')
    expect(zhEntry?.images.map((image) => image.section ?? 'lead')).toEqual(['lead', '展开状态', '内页', '封底'])

    // 4. Media.beforeDelete guards the new upload fields and the body rich text; usage names the publication fields.
    const guardRes = await api('DELETE', `/media/${page.id}`, admin.token)
    expect(guardRes.status).toBe(409)
    const report = await mediaReferenceReport(await createLocalReq({}, cms), page.id)
    expect(report.blocking).toEqual(expect.arrayContaining([
      expect.objectContaining({ resource: 'publications', field: 'insidePagesImages', state: 'published' }),
      expect.objectContaining({ resource: 'publications', field: 'insidePagesImages', state: 'draft' }),
    ]))

    const embedded = await makeImage('runtime-embedded')
    const rich = await cms.create({
      collection: 'publications', draft: true, locale: 'en',
      data: { slug: 'rich-body-pub', title: 'Rich Body Pub', body: imageOnlyDoc(embedded.id) as never },
    })
    expect((await api('DELETE', `/media/${embedded.id}`, admin.token)).status).toBe(409)
    const richReport = await mediaReferenceReport(await createLocalReq({}, cms), embedded.id)
    expect(richReport.blocking).toEqual(expect.arrayContaining([
      expect.objectContaining({ resource: 'publications', field: 'body', state: 'draft' }),
    ]))
    await cms.update({ collection: 'publications', id: rich.id, draft: true, locale: 'en', data: { body: doc('Cleared') } })
    expect((await api('DELETE', `/media/${embedded.id}`, admin.token)).status).toBe(200)
  })
})

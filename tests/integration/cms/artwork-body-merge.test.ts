import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createLocalReq, type Migration, type Payload } from 'payload'
import sharp from 'sharp'
import { DELETE, GET, PATCH, POST } from '../../../src/app/(payload)/api/[...slug]/route'
import { Artworks } from '../../../src/collections/Artworks'
import { getArchive } from '../../../src/lib/content/archive'
import { sharedFields, textPaths } from '../../../src/lib/content/languages'
import { searchArchive } from '../../../src/lib/content/search'
import { mediaPaths, mediaReferenceReport } from '../../../src/lib/media/references'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'
import { createAndLoginMfaUser } from '../../setup/mfa-test-auth'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('artwork_body_merge'))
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

const relationshipDoc = (mediaId: number) => ({
  root: {
    type: 'root', direction: null, format: '', indent: 0, version: 1,
    children: [{ type: 'relationship', version: 2, relationTo: 'media', value: mediaId }],
  },
})

const linkDoc = (mediaId: number) => ({
  root: {
    type: 'root', direction: null, format: '', indent: 0, version: 1,
    children: [{
      type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
      children: [{
        type: 'link', version: 3, direction: null, format: '', indent: 0,
        fields: { linkType: 'internal', doc: { relationTo: 'media', value: mediaId } },
        children: [{ type: 'text', version: 1, text: 'Plate link', detail: 0, format: 0, mode: 'normal', style: '' }],
      }],
    }],
  },
})

const bodyJson = (...paragraphs: string[]) => JSON.stringify(doc(...paragraphs))

describe('HIY-61 artwork body merge (A08), snapshot integrity, privacy, HIY-16, and Media.beforeDelete', () => {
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
    const data = await sharp({ create: { width: 48, height: 36, channels: 3, background: '#876' } }).png().toBuffer()
    return cms.create({
      collection: 'media',
      locale: 'en',
      data: { alt: name },
      file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length },
    })
  }

  beforeAll(async () => { cms = await getPayloadClient() })
  afterAll(async () => { await cms?.destroy() })

  it('links 21st migration snapshot prevId to HIY-53 baseline with strictly 4 added columns across 64 tables', () => {
    expect(migrations).toHaveLength(24)
    // The publication gallery merge (#22), HIY-66 A26 (#23) and HIY-65 (#24) append after this one.
    expect(position).toBe(migrations.length - 4)
    expect(migrations[position + 1]?.name).toBe('20270101_084858_publication_gallery_body_merge')
    expect(migrations[position + 2]?.name).toBe('20270101_203132_hiy66_about_sections')
    expect(migrationName > '20261231_142056_hiy53_published_at_precision').toBe(true)

    const base = JSON.parse(readFileSync(resolve('src/migrations/20261231_142056_hiy53_published_at_precision.json'), 'utf8')) as {
      id: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown> }>
    }
    const next = JSON.parse(readFileSync(resolve(`src/migrations/${migrationName}.json`), 'utf8')) as {
      id: string
      prevId: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown> }>
    }

    expect(base.id).toBe('5fe3177a-7d3f-4f9f-9bd4-b829bb678c05')
    expect(next.prevId).toBe(base.id)
    expect(Object.keys(base.tables)).toHaveLength(64)
    expect(Object.keys(next.tables)).toHaveLength(64)

    const changedTables = Object.keys(base.tables)
      .filter((table) => JSON.stringify(base.tables[table]) !== JSON.stringify(next.tables[table]))
      .sort()
    expect(changedTables).toEqual(['_artworks_v_locales', 'artworks_locales'])

    for (const [table, expected] of [
      ['artworks_locales', ['body_backup', 'search_text']],
      ['_artworks_v_locales', ['version_body_backup', 'version_search_text']],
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

  it('fails closed before any write on conflicts, image-only body, invalid JSON, or invalid locale; migrates dual-state rows idempotently; guards rollback', async () => {
    await cms.db.migrate({ migrations: migrations.slice(0, position) })
    expect(await columns('artworks_locales')).not.toContain('body_backup')
    expect(await columns('artworks_locales')).not.toContain('search_text')
    expect(await columns('_artworks_v_locales')).not.toContain('version_body_backup')
    expect(await columns('_artworks_v_locales')).not.toContain('version_search_text')

    await run(`INSERT INTO artworks (id, slug, base_locale, published_once) VALUES
      (1, 'summary-only', 'en', 'en,zh'),
      (2, 'contains-summary', 'en', 'en,zh'),
      (3, 'no-summary', 'en', 'en,zh'),
      (4, 'conflict-work', 'en', 'en,zh'),
      (5, 'image-body-work', 'en', 'en,zh'),
      (6, 'bad-json-work', 'en', 'en,zh')`)
    await run(`INSERT INTO artworks_locales (id, title, summary, body, _locale, _parent_id, _status) VALUES
      (1, 'Only Sum', 'Summary EN only.', NULL, 'en', 1, 'published'),
      (2, '仅摘要', '仅中文摘要。', '${bodyJson('')}', 'zh', 1, 'draft'),
      (3, 'Contains', 'Same intro.', '${bodyJson('Same  intro.', 'More EN body.')}', 'en', 2, 'published'),
      (4, '已包含', '相同开头', '${bodyJson('前缀 相同 开头 后缀')}', 'zh', 2, 'published'),
      (5, 'Body Only', NULL, '${bodyJson('Pure EN body.')}', 'en', 3, 'published'),
      (6, 'Both Empty', '', NULL, 'zh', 3, 'draft'),
      (7, 'Conflict', 'Different summary.', '${bodyJson('Unrelated body text.')}', 'en', 4, 'published'),
      (8, 'Image Body', 'Caption summary.', '${JSON.stringify(imageOnlyDoc(1))}', 'en', 5, 'draft'),
      (9, 'Bad JSON', 'Sum.', '{not-json', 'en', 6, 'draft')`)
    await run(`INSERT INTO _artworks_v (id, parent_id, version_slug, version_base_locale, version_published_once, latest, created_at, updated_at, version_updated_at, version_created_at) VALUES
      (1, 1, 'summary-only', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time}),
      (2, 2, 'contains-summary', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time}),
      (3, 3, 'no-summary', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time}),
      (4, 4, 'conflict-work', 'en', 'en,zh', 1, ${time}, ${time}, ${time}, ${time})`)
    await run(`INSERT INTO _artworks_v_locales (id, version_title, version_summary, version_body, _locale, _parent_id, version__status) VALUES
      (1, 'Draft Only Sum', 'Draft EN sum.', NULL, 'en', 1, 'draft'),
      (2, '草稿仅摘要', '草稿中文摘要。', NULL, 'zh', 1, 'draft'),
      (3, 'Draft Contains', 'Draft intro.', '${bodyJson('Draft intro.', 'Draft rest.')}', 'en', 2, 'published'),
      (4, 'Draft No Sum', NULL, '${bodyJson('Draft body only.')}', 'en', 3, 'draft'),
      (5, 'Draft Conflict', 'Other draft sum.', '${bodyJson('Other draft body.')}', 'en', 4, 'draft'),
      (6, 'Bad Locale', NULL, NULL, 'fr', 3, 'draft')`)

    const snapshotBefore = {
      live: await rows('SELECT id, body, summary, _status FROM artworks_locales ORDER BY id'),
      draft: await rows('SELECT id, version_body, version_summary, version__status FROM _artworks_v_locales ORDER BY id'),
    }

    // Preflight MUST fail closed before adding any columns or mutating any rows.
    // Call up() directly because Payload's cms.db.migrate() catches errors and calls process.exit(1).
    const conflictErr = await migrations[position]
      .up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never)
      .catch((err: unknown) => err)
    expect(String(conflictErr)).toContain('preflight stopped before any write')
    expect(String(conflictErr)).toContain('artworks_locales row id=7')
    expect(String(conflictErr)).toContain('artworks_locales row id=8')
    expect(String(conflictErr)).toContain('artworks_locales row id=9')
    expect(String(conflictErr)).toContain('_artworks_v_locales row id=5')
    expect(String(conflictErr)).toContain('_artworks_v_locales row id=6')
    expect(await columns('artworks_locales')).not.toContain('body_backup')
    expect(await columns('artworks_locales')).not.toContain('search_text')
    expect(await columns('_artworks_v_locales')).not.toContain('version_body_backup')
    expect(await rows('SELECT id, body, summary, _status FROM artworks_locales ORDER BY id')).toEqual(snapshotBefore.live)
    expect(await rows('SELECT id, version_body, version_summary, version__status FROM _artworks_v_locales ORDER BY id')).toEqual(snapshotBefore.draft)

    // Resolve conflicts and inject a mid-write trigger failure to prove full transactional rollback (schema + data).
    await run(`UPDATE artworks_locales SET summary = 'Unrelated body text.' WHERE id = 7`)
    await run(`UPDATE artworks_locales SET summary = NULL WHERE id = 8`)
    await run(`UPDATE artworks_locales SET body = NULL WHERE id = 9`)
    await run(`UPDATE _artworks_v_locales SET version_summary = 'Other draft body.' WHERE id = 5`)
    await run(`DELETE FROM _artworks_v_locales WHERE id = 6`)

    await run(`CREATE TRIGGER fail_artwork_merge BEFORE UPDATE ON artworks_locales BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
    try {
      const injectedErr = await migrations[position]
        .up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never)
        .catch((err: unknown) => err)
      expect(injectedErr).toBeInstanceOf(Error)
      const cause = (injectedErr as { cause?: unknown }).cause
      expect(`${String(injectedErr)}\n${String(cause ?? '')}`).toContain('injected failure')
      expect(await columns('artworks_locales')).not.toContain('body_backup')
      expect(await columns('artworks_locales')).not.toContain('search_text')
    } finally {
      await run(`DROP TRIGGER IF EXISTS fail_artwork_merge`)
    }

    // Run real migration.
    const info = vi.spyOn(cms.logger, 'info')
    await cms.db.migrate()
    const logged = info.mock.calls.flat().join('\n')
    expect(logged).toContain('artwork body merge precheck: 9 artworks_locales rows, 3 summary-only, 3 body-contains-summary, 0 already marked.')
    expect(logged).toContain('artwork body merge precheck: 5 _artworks_v_locales rows, 2 summary-only, 2 body-contains-summary, 0 already marked.')

    const liveRows = Object.fromEntries((await rows('SELECT * FROM artworks_locales ORDER BY id')).map((r) => [Number(r.id), r]))
    // Summary-only: body populated, backup stored, search_text backfilled, summary and _status untouched.
    expect(JSON.parse(String(liveRows[1].body)).root.children[0].children[0].text).toBe('Summary EN only.')
    expect(JSON.parse(String(liveRows[1].body_backup))).toEqual({ originalBody: null, rule: 'summary-only' })
    expect(liveRows[1].search_text).toBe('Summary EN only.')
    expect(liveRows[1].summary).toBe('Summary EN only.')
    expect(liveRows[1]._status).toBe('published')
    expect(JSON.parse(String(liveRows[2].body)).root.children[0].children[0].text).toBe('仅中文摘要。')
    expect(JSON.parse(String(liveRows[2].body_backup)).rule).toBe('summary-only')
    expect(liveRows[2]._status).toBe('draft')

    // Body-contains-summary (whitespace-insensitive, opening or embedded): body untouched, backup stored.
    expect(liveRows[3].search_text).toBe('Same  intro.\nMore EN body.')
    expect(JSON.parse(String(liveRows[3].body_backup)).rule).toBe('body-contains-summary')
    expect(liveRows[4].search_text).toBe('前缀 相同 开头 后缀')
    expect(JSON.parse(String(liveRows[4].body_backup)).rule).toBe('body-contains-summary')

    // No summary: body untouched, body_backup NULL, search_text backfilled.
    expect(liveRows[5].body_backup).toBeNull()
    expect(liveRows[5].search_text).toBe('Pure EN body.')
    expect(liveRows[6].body_backup).toBeNull()
    expect(liveRows[6].search_text).toBe('')
    expect(liveRows[8].body_backup).toBeNull()
    expect(liveRows[8].search_text).toBe('')

    // Draft table (_artworks_v_locales) migrated identically without altering version__status.
    const draftRows = Object.fromEntries((await rows('SELECT * FROM _artworks_v_locales ORDER BY id')).map((r) => [Number(r.id), r]))
    expect(JSON.parse(String(draftRows[1].version_body)).root.children[0].children[0].text).toBe('Draft EN sum.')
    expect(JSON.parse(String(draftRows[1].version_body_backup)).rule).toBe('summary-only')
    expect(draftRows[1].version_search_text).toBe('Draft EN sum.')
    expect(draftRows[1].version__status).toBe('draft')
    expect(draftRows[3].version_search_text).toBe('Draft intro.\nDraft rest.')
    expect(draftRows[3].version__status).toBe('published')
    expect(draftRows[4].version_body_backup).toBeNull()
    expect(draftRows[4].version_search_text).toBe('Draft body only.')

    // Idempotent re-run: even after body changes on an already-marked row, up() skips it without conflict or duplication.
    await run(`UPDATE artworks_locales SET body = '${bodyJson('Edited after merge.')}' WHERE id = 1`)
    await migrations[position].up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never)
    expect((await rows('SELECT body FROM artworks_locales WHERE id = 1'))[0].body).toBe(bodyJson('Edited after merge.'))

    // down() refuses rollback when live OR draft backup is non-null.
    await expect(
      migrations[position].down({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never),
    ).rejects.toThrow(/restore the pre-migration snapshot/)

    // Even when only draft holds a backup, down() still refuses rollback.
    await run(`UPDATE artworks_locales SET body_backup = NULL`)
    await expect(
      migrations[position].down({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never),
    ).rejects.toThrow(/_artworks_v_locales rows hold a body backup/)

    // With all backups empty and row 1 restored to non-conflicting content, down() drops all 4 columns cleanly and re-up restores them with zero FK issues.
    await run(`UPDATE artworks_locales SET body = '${bodyJson('Summary EN only.')}' WHERE id = 1`)
    await run(`UPDATE _artworks_v_locales SET version_body_backup = NULL`)
    await cms.db.migrateDown()
    expect(await columns('artworks_locales')).not.toContain('body_backup')
    expect(await columns('artworks_locales')).not.toContain('search_text')
    expect(await columns('_artworks_v_locales')).not.toContain('version_body_backup')
    expect(await columns('_artworks_v_locales')).not.toContain('version_search_text')
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    await cms.db.migrate()
    expect(await columns('artworks_locales')).toContain('body_backup')
    expect(await columns('artworks_locales')).toContain('search_text')
    expect(await columns('_artworks_v_locales')).toContain('version_body_backup')
    expect(await columns('_artworks_v_locales')).toContain('version_search_text')
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  })

  it('maintains localized searchText, keeps body optional, blocks draft/private leaks, and preserves HIY-16/A09/A10 metadata', async () => {
    await cms.db.migrate()
    // Field metadata checks: summary retired via NoField (still in textPaths!), displayOrder still in sharedFields,
    // support (A10) intact, catalogueNumber & seo annotated "Not shown on website" / "前台暂不显示".
    expect(textPaths(Artworks.fields)).toContain('summary')
    expect(sharedFields(Artworks.fields).map(({ path }) => path)).toContain('displayOrder')
    const flattenedNames = Artworks.fields.flatMap((field) => 'name' in field ? [field.name] : [])
    expect(flattenedNames).not.toContain('_other_summary')
    const supportField = Artworks.fields.find((field) => 'name' in field && field.name === 'support')
    expect(supportField).toBeDefined()
    const catalogueField = Artworks.fields.find((field) => 'name' in field && field.name === 'catalogueNumber') as { admin?: { description?: unknown } }
    expect(catalogueField?.admin?.description).toEqual({ en: 'Not shown on website', zh: '前台暂不显示' })
    const seoGroup = Artworks.fields.find((field) => 'name' in field && field.name === 'seo') as {
      admin?: { description?: unknown }
      fields: { type: string; name?: string; admin?: { description?: unknown }; fields?: { name?: string; virtual?: boolean; admin?: { description?: unknown } }[] }[]
    }
    expect(seoGroup?.admin?.description).toEqual({ en: 'Not shown on website', zh: '前台暂不显示' })
    const seoLeafFields = seoGroup.fields
      .flatMap((sub) => sub.type === 'row' && sub.fields ? sub.fields : [sub])
      .filter((sub) => sub.name && !sub.virtual && !sub.name.startsWith('_'))
    expect(seoLeafFields.map((f) => f.name).sort()).toEqual(['description', 'image', 'title'])
    for (const sub of seoLeafFields) {
      expect(sub.admin?.description, sub.name).toEqual({ en: 'Not shown on website', zh: '前台暂不显示' })
    }
    // bodyBackup (json) and searchText (text) must not appear in mediaPaths.
    expect(mediaPaths(Artworks.fields)).toEqual([
      { path: 'images', rich: false, localized: false },
      { path: 'body', rich: true, localized: true },
      { path: 'seo.image', rich: false, localized: false },
    ])

    const plate = await makeImage('runtime-plate')
    const admin = await createAndLoginMfaUser(cms, { email: 'a08-admin@example.test', password: 'test-local-password-a08', role: 'admin' })
    const editor = await createAndLoginMfaUser(cms, {
      email: 'a08-editor@example.test', password: 'test-local-password-a08', role: 'editor', assignedCollections: ['artworks'],
    })

    // 1. Body is OPTIONAL on publish (only title + images required).
    const noBodyWork = await cms.create({
      collection: 'artworks', draft: true, locale: 'en',
      data: { slug: 'optional-body-work', title: 'Optional Body Work', images: [plate.id] },
    })
    await expect(cms.update({ collection: 'artworks', id: noBodyWork.id, locale: 'en', data: { _status: 'published' } })).resolves.toBeTruthy()
    expect((await rows(`SELECT search_text FROM artworks_locales WHERE _parent_id = ${noBodyWork.id} AND _locale = 'en'`))[0].search_text).toBe('')

    // 2. Client-supplied searchText / bodyBackup is ignored; searchText tracks body per locale; read: () => false hides them from everyone.
    const createRes = await api('POST', '/artworks?draft=true&locale=zh', editor.token, {
      slug: 'search-isolation-work',
      title: '隔离测试作品',
      images: [plate.id],
      body: doc('公开中文作品简介针词'),
      searchText: 'FORGED_CLIENT_SEARCH',
      bodyBackup: { forged: true },
    })
    expect(createRes.status).toBe(201)
    const workId = Number(createRes.json.doc.id)
    expect('searchText' in createRes.json.doc).toBe(false)
    expect('bodyBackup' in createRes.json.doc).toBe(false)

    await cms.update({
      collection: 'artworks', id: workId, draft: true, locale: 'en',
      data: { title: 'Isolation Work', body: doc('SECRET_EN_DRAFT_NEEDLE') },
    })
    // Publish ZH only: EN draft body MUST NOT leak into ZH searchText or public search.
    await cms.update({ collection: 'artworks', id: workId, locale: 'zh', data: { _status: 'published' } })
    expect((await rows(`SELECT search_text FROM artworks_locales WHERE _parent_id = ${workId} AND _locale = 'zh'`))[0].search_text).toBe('公开中文作品简介针词')
    expect((await searchArchive('zh', 'FORGED_CLIENT_SEARCH', 1)).totalDocs).toBe(0)
    expect((await searchArchive('zh', 'SECRET_EN_DRAFT_NEEDLE', 1)).totalDocs).toBe(0)
    expect((await searchArchive('en', 'SECRET_EN_DRAFT_NEEDLE', 1)).totalDocs).toBe(0)
    expect((await searchArchive('zh', '公开中文作品简介针词', 1)).docs).toMatchObject([
      { type: 'artwork', slug: 'search-isolation-work', summary: '公开中文作品简介针词' },
    ])

    // Private columns hidden from anonymous, editor, and admin REST reads.
    for (const token of [undefined, editor.token, admin.token]) {
      const readRes = await api('GET', `/artworks/${workId}?locale=zh`, token)
      expect(readRes.status).toBe(200)
      expect('searchText' in readRes.json).toBe(false)
      expect('bodyBackup' in readRes.json).toBe(false)
    }

    // Publish EN v1, then save draft EN v2 -> public search matches v1, NEVER v2.
    await cms.update({ collection: 'artworks', id: workId, locale: 'en', data: { body: doc('PUBLIC_EN_V1_NEEDLE'), _status: 'published' } })
    await cms.update({ collection: 'artworks', id: workId, locale: 'en', draft: true, data: { body: doc('SECRET_EN_V2_NEEDLE') } })
    expect((await searchArchive('en', 'PUBLIC_EN_V1_NEEDLE', 1)).docs).toMatchObject([
      { type: 'artwork', slug: 'search-isolation-work', summary: 'PUBLIC_EN_V1_NEEDLE' },
    ])
    expect((await searchArchive('en', 'SECRET_EN_V2_NEEDLE', 1)).totalDocs).toBe(0)
    expect((await getArchive('en')).entries.find((e) => e.slug === 'search-isolation-work')?.summary).toBe('PUBLIC_EN_V1_NEEDLE')

    // Bulk update without body must preserve existing live search_text and never pull draft body.
    await cms.update({ collection: 'artworks', where: { id: { equals: workId } }, locale: 'en', draft: false, data: { catalogueNumber: 'CAT-9' } })
    expect((await rows(`SELECT search_text FROM artworks_locales WHERE _parent_id = ${workId} AND _locale = 'en'`))[0].search_text).toBe('PUBLIC_EN_V1_NEEDLE')

    // Unpublish EN -> removed from public search immediately.
    await cms.update({ collection: 'artworks', id: workId, locale: 'en', data: { _status: 'draft' } })
    expect((await searchArchive('en', 'PUBLIC_EN_V1_NEEDLE', 1)).totalDocs).toBe(0)

    // locale: 'all' draft update writes per-locale search_text cleanly.
    await cms.update({
      collection: 'artworks', id: workId, draft: true, locale: 'all' as never,
      data: { body: { en: doc('ALL_EN_BODY'), zh: doc('ALL_ZH_BODY') } } as never,
    })
    const draftLocaleSearch = await rows(`SELECT _locale, version_search_text FROM _artworks_v_locales WHERE _parent_id = (SELECT id FROM _artworks_v WHERE parent_id = ${workId} AND latest = 1 ORDER BY id DESC LIMIT 1) ORDER BY _locale`)
    expect(draftLocaleSearch).toEqual([
      { _locale: 'en', version_search_text: 'ALL_EN_BODY' },
      { _locale: 'zh', version_search_text: 'ALL_ZH_BODY' },
    ])

    // Clearing body clears search_text.
    await cms.update({ collection: 'artworks', id: workId, draft: true, locale: 'en', data: { body: null } })
    const afterClear = await rows(`SELECT version_search_text FROM _artworks_v_locales WHERE _parent_id = (SELECT id FROM _artworks_v WHERE parent_id = ${workId} AND latest = 1 ORDER BY id DESC LIMIT 1) AND _locale = 'en'`)
    expect(afterClear).toEqual([{ version_search_text: '' }])
  })

  it('returns HTTP 409 when media is referenced in artworks.body (draft/published, EN/ZH, upload/relationship/link) and allows delete once removed', async () => {
    await cms.db.migrate()
    const admin = await createAndLoginMfaUser(cms, { email: 'media-del-admin@example.test', password: 'test-local-password-md', role: 'admin' })
    const mainPlate = await makeImage('main-plate')

    // 1. Upload node in EN published & draft, ZH published & draft.
    for (const locale of ['en', 'zh'] as const) {
      const embedded = await makeImage(`embed-${locale}`)
      const work = await cms.create({
        collection: 'artworks', draft: true, locale,
        data: { slug: `media-guard-${locale}`, title: `Guard ${locale}`, images: [mainPlate.id], body: imageOnlyDoc(embedded.id) as never },
      })
      // Blocked in draft.
      const draftBlocked = await api('DELETE', `/media/${embedded.id}`, admin.token)
      expect(draftBlocked.status).toBe(409)
      // Publish, then clear ONLY draft -> still blocked because live published body embeds it!
      await cms.update({ collection: 'artworks', id: work.id, locale, data: { _status: 'published' } })
      await cms.update({ collection: 'artworks', id: work.id, locale, draft: true, data: { body: doc('Draft cleared') } })
      const pubBlocked = await api('DELETE', `/media/${embedded.id}`, admin.token)
      expect(pubBlocked.status).toBe(409)
      // Simulate historical bodyBackup containing the image id -> must NOT block deletion once published without it.
      await run(`UPDATE artworks_locales SET body_backup = '${JSON.stringify({ originalBody: imageOnlyDoc(embedded.id) })}' WHERE _parent_id = ${work.id} AND _locale = '${locale}'`)
      await cms.update({ collection: 'artworks', id: work.id, locale, data: { body: doc('Published cleared'), _status: 'published' } })
      const report = await mediaReferenceReport(await createLocalReq({}, cms), embedded.id)
      expect(report.blocking).toEqual([])
      expect(report.historical.some((use) => use.resource === 'artworks' && use.field === 'body')).toBe(true)
      const deleted = await api('DELETE', `/media/${embedded.id}`, admin.token)
      expect(deleted.status).toBe(200)
    }

    // 2. Relationship node and internal link node in artworks.body also trigger HTTP 409.
    for (const [label, builder] of [['rel', relationshipDoc], ['link', linkDoc]] as const) {
      const target = await makeImage(`embed-${label}`)
      const work = await cms.create({
        collection: 'artworks', draft: true, locale: 'en',
        data: { slug: `media-guard-${label}`, title: `Guard ${label}`, images: [mainPlate.id], body: builder(target.id) as never },
      })
      expect((await api('DELETE', `/media/${target.id}`, admin.token)).status).toBe(409)
      await cms.update({ collection: 'artworks', id: work.id, draft: true, locale: 'en', data: { body: doc('Cleared') } })
      expect((await api('DELETE', `/media/${target.id}`, admin.token)).status).toBe(200)
    }

    // 3. Stale unpublished locale row fix: image in EN unpublished draft while ZH is published (no image),
    // then removed from EN draft -> delete MUST succeed (200), not falsely 409 on stale artworks_locales EN row!
    const staleImg = await makeImage('stale-en-draft')
    const mixedWork = await cms.create({
      collection: 'artworks', draft: true, locale: 'en',
      data: { slug: 'media-stale-locale', title: 'Stale EN', images: [mainPlate.id], body: imageOnlyDoc(staleImg.id) as never },
    })
    // Simulate a legacy stale live row in artworks_locales where _locale='en' is still 'draft' while 'zh' is 'published'.
    await cms.update({ collection: 'artworks', id: mixedWork.id, draft: true, locale: 'zh', data: { title: '仅中文已发布', body: doc('无图') } })
    await cms.update({ collection: 'artworks', id: mixedWork.id, locale: 'zh', data: { _status: 'published' } })
    await run(`UPDATE artworks_locales SET body = '${JSON.stringify(imageOnlyDoc(staleImg.id))}' WHERE _parent_id = ${mixedWork.id} AND _locale = 'en' AND _status = 'draft'`)
    await cms.update({ collection: 'artworks', id: mixedWork.id, draft: true, locale: 'en', data: { body: doc('Removed from EN draft') } })
    expect((await api('DELETE', `/media/${staleImg.id}`, admin.token)).status).toBe(200)
  })
})

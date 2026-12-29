import { sql } from '@payloadcms/db-sqlite'
import { afterAll, expect, it } from 'vitest'
import { createLocalReq, type Migration, type Payload } from 'payload'
import { up, down } from '../../../src/migrations/20261230_002700_exhibition_preface'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations } from '../../../src/migrations'
import { prefaceText } from '../../../src/lib/content/exhibition-preface'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { createBackup, restoreBackup } from '../../../src/lib/payload/backup'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

let cms: Payload
afterAll(async () => { await cms?.destroy() })

it('preflights all locales before writes and merges public and draft history without changing status', async () => {
  cms = await getPayloadClient()
  const position = migrations.findIndex(({ name }) => name.endsWith('exhibition_preface'))
  await cms.db.migrate({ migrations: migrations.slice(0, position) as Migration[] })
  const db = cms.db as unknown as { drizzle: { run: (query: ReturnType<typeof sql>) => Promise<unknown>; all: (query: ReturnType<typeof sql>) => Promise<Record<string, unknown>[]> } }
  const run = db.drizzle.run.bind(db.drizzle), all = db.drizzle.all.bind(db.drizzle)
  const body = JSON.stringify(plainTextBody(['Body with formatting']))
  await run(sql`INSERT INTO exhibitions (id, slug) VALUES (1, 'migrate-show')`)
  await run(sql`INSERT INTO exhibitions_locales (id, title, summary, body, _locale, _parent_id, _status) VALUES
    (1, 'Show', 'Summary', ${body}, 'en', 1, 'published'),
    (2, '展览', '中文摘要', 'bad-json', 'zh', 1, 'draft')`)
  await run(sql`ALTER TABLE exhibitions ADD exhibition_status text`)
  await run(sql`UPDATE exhibitions SET exhibition_status = 'upcoming' WHERE id = 1`)
  const latest = migrations[position]
  const args = { db: db.drizzle, payload: cms, req: await createLocalReq({}, cms) } as unknown as Parameters<typeof up>[0]
  await expect(up(args)).rejects.toThrow(/manual review/)
  await expect(up(args)).rejects.toThrow(/manual status=upcoming, date-derived=tbc/)
  expect((await all(sql`PRAGMA table_info(exhibitions_locales)`)).map(({ name }) => name)).not.toContain('original_body')
  expect((await all(sql`SELECT body FROM exhibitions_locales WHERE id = 1`))[0].body).toBe(body)
  await run(sql`UPDATE exhibitions_locales SET body = ${JSON.stringify(plainTextBody(['中 文 摘 要']))} WHERE id = 2`)
  await run(sql`UPDATE exhibitions SET exhibition_status = NULL WHERE id = 1`)
  const database = fileURLToPath(process.env.DATABASE_URL!)
  const snapshot = join(dirname(database), 'before-preface')
  const restored = join(dirname(database), 'restored-preface')
  await createBackup({ database, media: process.env.MEDIA_DIR!, destination: snapshot })
  // A failure after ALTER TABLE must roll back the complete unit, including its schema.
  await run(sql`CREATE TRIGGER fail_preface BEFORE UPDATE ON exhibitions_locales BEGIN SELECT RAISE(ABORT, 'injected preface failure'); END`)
  await expect(up(args)).rejects.toThrow()
  expect((await all(sql`PRAGMA table_info(exhibitions_locales)`)).map(({ name }) => name)).not.toContain('original_body')
  expect((await all(sql`SELECT body FROM exhibitions_locales WHERE id = 1`))[0].body).toBe(body)
  await restoreBackup(snapshot, restored)
  const restoredDb = new DatabaseSync(join(restored, 'yyh.db'), { readOnly: true })
  try {
    expect(restoredDb.prepare('SELECT body FROM exhibitions_locales WHERE id = 1').get()?.body).toBe(body)
    expect(restoredDb.prepare('PRAGMA table_info(exhibitions_locales)').all().map(({ name }) => name)).not.toContain('original_body')
    expect(restoredDb.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  } finally { restoredDb.close() }
  await run(sql`DROP TRIGGER fail_preface`)
  await run(sql`INSERT INTO _exhibitions_v (id, parent_id, version_slug, latest) VALUES (1, 1, 'migrate-show', 1)`)
  await run(sql`INSERT INTO _exhibitions_v_locales (id, version_title, version_summary, version_body, _locale, _parent_id, version__status)
    VALUES (1, 'Draft', 'Draft summary', ${body}, 'en', 1, 'draft')`)
  await cms.db.migrate({ migrations: [latest] as Migration[] })
  const publicRows = await all(sql`SELECT summary, body, original_body, search_text, _status FROM exhibitions_locales ORDER BY id`)
  expect(publicRows[0]).toMatchObject({ summary: 'Summary', original_body: body, search_text: 'Summary\nBody with formatting', _status: 'published' })
  expect(prefaceText(JSON.parse(String(publicRows[0].body)))).toBe('Summary\nBody with formatting')
  expect(prefaceText(JSON.parse(String(publicRows[1].body)))).toBe('中 文 摘 要')
  expect(publicRows[1]._status).toBe('draft')
  const [version] = await all(sql`SELECT version_summary, version_body, version_original_body, version__status FROM _exhibitions_v_locales`)
  expect(version).toMatchObject({ version_summary: 'Draft summary', version_original_body: body, version__status: 'draft' })
  expect(prefaceText(JSON.parse(String(version.version_body)))).toBe('Draft summary\nBody with formatting')
  await expect(down(args)).rejects.toThrow(/full pre-deploy backup/)
})

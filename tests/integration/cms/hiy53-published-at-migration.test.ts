import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('hiy53_published_at_precision'))
const migrationName = migrations[position]?.name ?? ''

const EXPECTED_TARGETS = [
  { table: 'articles', column: 'published_at_precision' },
  { table: '_articles_v', column: 'version_published_at_precision' },
  { table: 'publications', column: 'published_at_precision' },
  { table: '_publications_v', column: 'version_published_at_precision' },
] as const

describe('HIY-53 SQLite migration, 64-table snapshot, and rollback guard', () => {
  let cms: Payload

  const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
  const rows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

  const tableColumns = async (table: string): Promise<string[]> => {
    const info = await rows(`PRAGMA table_info("${table}")`)
    return info.map((column) => String(column.name))
  }

  beforeAll(async () => {
    cms = await getPayloadClient()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('links 20th migration snapshot prevId to HIY-118 baseline with strictly 4 added columns across 64 tables', () => {
    expect(position).toBeGreaterThanOrEqual(1)
    expect(migrations[position - 1]?.name).toBe('20261231_043841_hiy118_artwork_relations')
    expect(migrationName > '20261231_043841_hiy118_artwork_relations').toBe(true)

    const base = JSON.parse(readFileSync(resolve('src/migrations/20261231_043841_hiy118_artwork_relations.json'), 'utf8')) as {
      id: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown> }>
    }
    const next = JSON.parse(readFileSync(resolve(`src/migrations/${migrationName}.json`), 'utf8')) as {
      id: string
      prevId: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown> }>
    }

    expect(base.id).toBe('bc0fd2aa-4a90-4746-b990-da1e7659aa1c')
    expect(next.prevId).toBe(base.id)
    expect(Object.keys(base.tables)).toHaveLength(64)
    expect(Object.keys(next.tables)).toHaveLength(64)

    const changedTables: string[] = []
    for (const table of Object.keys(base.tables)) {
      expect(next.tables[table]).toBeDefined()
      if (JSON.stringify(base.tables[table]) !== JSON.stringify(next.tables[table])) {
        changedTables.push(table)
      }
    }
    expect(changedTables.sort()).toEqual(['_articles_v', '_publications_v', 'articles', 'publications'])

    for (const { table, column } of EXPECTED_TARGETS) {
      const addedCols = Object.keys(next.tables[table].columns).filter((col) => !(col in base.tables[table].columns))
      const removedCols = Object.keys(base.tables[table].columns).filter((col) => !(col in next.tables[table].columns))
      const addedIdx = Object.keys(next.tables[table].indexes).filter((idx) => !(idx in base.tables[table].indexes))
      const removedIdx = Object.keys(base.tables[table].indexes).filter((idx) => !(idx in next.tables[table].indexes))
      expect(addedCols).toEqual([column])
      expect(removedCols).toEqual([])
      expect(addedIdx).toEqual([])
      expect(removedIdx).toEqual([])
    }
  })

  it('migrates up with zero backfill, refuses down over non-null precision, and cleanly runs down -> re-up when empty', async () => {
    await cms.db.migrate({ migrations: migrations.slice(0, position) })
    for (const { table, column } of EXPECTED_TARGETS) {
      expect(await tableColumns(table)).not.toContain(column)
    }

    // Seed pre-HIY53 legacy records with 12:00Z timestamps before running migration #20.
    const legacyTs = '2004-06-18T12:00:00.000Z'
    await run(`INSERT INTO articles (id, slug, type, published_at, base_locale) VALUES (1, 'legacy-art', 'literature', '${legacyTs}', 'en')`)
    await run(`INSERT INTO articles_locales (title, _locale, _parent_id, _status) VALUES ('Legacy Article', 'en', 1, 'published')`)
    await run(`INSERT INTO publications (id, slug, published_at, base_locale) VALUES (1, 'legacy-pub', '${legacyTs}', 'en')`)
    await run(`INSERT INTO publications_locales (title, _locale, _parent_id, _status) VALUES ('Legacy Publication', 'en', 1, 'published')`)

    const info = vi.spyOn(cms.logger, 'info')
    await cms.db.migrate()
    const logged = info.mock.calls.flat().join('\n')
    expect(logged).toContain('hiy53 date precision precheck: 1 articles rows, 0 already have precision.')
    expect(logged).toContain('hiy53 date precision precheck: 1 publications rows, 0 already have precision.')

    for (const { table, column } of EXPECTED_TARGETS) {
      expect(await tableColumns(table)).toContain(column)
    }
    // Zero backfill: legacy rows retain NULL precision and original 12:00Z timestamp.
    expect(await rows('SELECT published_at, published_at_precision FROM articles WHERE id = 1')).toEqual([
      { published_at: legacyTs, published_at_precision: null },
    ])
    expect(await rows('SELECT published_at, published_at_precision FROM publications WHERE id = 1')).toEqual([
      { published_at: legacyTs, published_at_precision: null },
    ])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // Idempotent re-run of up() succeeds without altering rows.
    await migrations[position].up({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never)
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // HARD REQ §7.8: down() refuses when any table holds a non-null precision value.
    await run(`UPDATE articles SET published_at_precision = 'year' WHERE id = 1`)
    await expect(
      migrations[position].down({ db: (cms.db as unknown as SQLiteAdapter).drizzle, payload: cms, req: {} } as never),
    ).rejects.toThrow(/export precision records and restore the pre-migration snapshot/)
    expect(await tableColumns('articles')).toContain('published_at_precision')

    // Once no row holds a non-null precision, migrateDown() cleanly drops all 4 columns and re-up restores them.
    await run(`UPDATE articles SET published_at_precision = NULL WHERE id = 1`)
    await cms.db.migrateDown()
    for (const { table, column } of EXPECTED_TARGETS) {
      expect(await tableColumns(table)).not.toContain(column)
    }
    expect(await rows('SELECT published_at FROM articles WHERE id = 1')).toEqual([{ published_at: legacyTs }])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // Re-up cleanly restores the 4 columns.
    await cms.db.migrate()
    for (const { table, column } of EXPECTED_TARGETS) {
      expect(await tableColumns(table)).toContain(column)
    }
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  })
})

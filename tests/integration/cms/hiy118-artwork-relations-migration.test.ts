import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('hiy118_artwork_relations'))
const migrationName = migrations[position]?.name ?? ''

const NEW_REL_COLUMNS = ['exhibitions_id', 'publications_id'] as const

describe('HIY-118 SQLite migration reversibility and snapshot integrity', () => {
  let cms: Payload

  const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
  const rows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

  const tableColumns = async (table: string): Promise<string[]> => {
    const info = await rows(`PRAGMA table_info("${table}")`)
    return info.map((column) => String(column.name))
  }

  const tableIndexes = async (table: string): Promise<string[]> => {
    const info = await rows(`PRAGMA index_list("${table}")`)
    return info.map((index) => String(index.name))
  }

  beforeAll(async () => {
    cms = await getPayloadClient()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('links snapshot prevId to HIY-63 article_body_merge baseline and limits delta strictly to artworks_rels and _artworks_v_rels', () => {
    expect(position).toBeGreaterThanOrEqual(2)
    expect(migrations.slice(position - 2, position + 1).map(({ name }) => name)).toEqual([
      '20261230_130803_hiy9_mfa_email',
      '20261231_040457_article_body_merge',
      '20261231_043841_hiy118_artwork_relations',
    ])
    expect(migrationName > '20261231_040457_article_body_merge').toBe(true)

    const base = JSON.parse(readFileSync(resolve('src/migrations/20261231_040457_article_body_merge.json'), 'utf8')) as {
      id: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown>; foreignKeys: Record<string, unknown> }>
    }
    const next = JSON.parse(readFileSync(resolve(`src/migrations/${migrationName}.json`), 'utf8')) as {
      id: string
      prevId: string
      tables: Record<string, { columns: Record<string, unknown>; indexes: Record<string, unknown>; foreignKeys: Record<string, unknown> }>
    }

    expect(base.id).toBe('4290e841-b875-458a-ad26-236e9995fc96')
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
    expect(changedTables.sort()).toEqual(['_artworks_v_rels', 'artworks_rels'])

    for (const table of ['artworks_rels', '_artworks_v_rels'] as const) {
      const addedCols = Object.keys(next.tables[table].columns).filter((col) => !(col in base.tables[table].columns)).sort()
      const removedCols = Object.keys(base.tables[table].columns).filter((col) => !(col in next.tables[table].columns))
      const addedIdx = Object.keys(next.tables[table].indexes).filter((idx) => !(idx in base.tables[table].indexes)).sort()
      const removedIdx = Object.keys(base.tables[table].indexes).filter((idx) => !(idx in next.tables[table].indexes))
      expect(addedCols).toEqual(['exhibitions_id', 'publications_id'])
      expect(removedCols).toEqual([])
      expect(addedIdx).toEqual([`${table}_exhibitions_id_idx`, `${table}_publications_id_idx`])
      expect(removedIdx).toEqual([])
    }
  })

  it('migrates up, persists artwork relations, rolls back cleanly without orphan rows, and re-applies cleanly', async () => {
    expect(position).toBeGreaterThan(0)

    // Migrate to the exact schema immediately before HIY-118.
    await cms.db.migrate({ migrations: migrations.slice(0, position) })
    for (const table of ['artworks_rels', '_artworks_v_rels']) {
      const cols = await tableColumns(table)
      for (const col of NEW_REL_COLUMNS) {
        expect(cols).not.toContain(col)
      }
    }

    // Seed pre-existing taxonomy + artwork + artwork_rels rows via SQL before HIY-118 runs.
    const term = await cms.create({
      collection: 'taxonomyTerms',
      data: { kind: 'genre', slug: 'mig-genre', name: 'Migration Genre' },
    })
    await run(`INSERT INTO artworks (id, slug, unit, size_bucket) VALUES (1, 'mig-existing-work', 'cm', 'unknown')`)
    await run(`INSERT INTO artworks_locales (title, _locale, _parent_id, _status) VALUES ('Pre-HIY118 Work', 'en', 1, 'draft')`)
    await run(`INSERT INTO artworks_rels ("order", parent_id, path, taxonomy_terms_id) VALUES (1, 1, 'genre', ${term.id})`)
    const ex = await cms.create({
      collection: 'exhibitions',
      draft: true,
      locale: 'en',
      data: { slug: 'mig-ex', title: 'Migration Ex' },
    })
    await run(`INSERT INTO publications (id, slug, base_locale) VALUES (1, 'mig-pub', 'en')`)
    await run(`INSERT INTO publications_locales (title, _locale, _parent_id, _status) VALUES ('Migration Pub', 'en', 1, 'draft')`)
    const pub = { id: 1 }

    // Apply HIY-118 migration (up).
    await cms.db.migrate()
    for (const table of ['artworks_rels', '_artworks_v_rels']) {
      const cols = await tableColumns(table)
      const indexes = await tableIndexes(table)
      for (const col of NEW_REL_COLUMNS) {
        expect(cols).toContain(col)
        expect(indexes).toContain(`${table}_${col}_idx`)
      }
    }

    // Persist relatedExhibitions and relatedPublications on draft (_artworks_v_rels) and main table (artworks_rels).
    await cms.update({
      collection: 'artworks',
      id: 1,
      draft: true,
      locale: 'en',
      data: { relatedExhibitions: [ex.id], relatedPublications: [pub.id] },
    })
    await run(`INSERT INTO artworks_rels ("order", parent_id, path, exhibitions_id) VALUES (1, 1, 'relatedExhibitions', ${ex.id})`)
    await run(`INSERT INTO artworks_rels ("order", parent_id, path, publications_id) VALUES (1, 1, 'relatedPublications', ${pub.id})`)

    const relRows = await rows(`SELECT path, exhibitions_id, publications_id FROM artworks_rels WHERE parent_id = 1 ORDER BY path`)
    expect(relRows).toEqual([
      { path: 'genre', exhibitions_id: null, publications_id: null },
      { path: 'relatedExhibitions', exhibitions_id: ex.id, publications_id: null },
      { path: 'relatedPublications', exhibitions_id: null, publications_id: pub.id },
    ])
    const versionRelRows = await rows(`SELECT path, exhibitions_id, publications_id FROM _artworks_v_rels WHERE path IN ('version.relatedExhibitions', 'version.relatedPublications') ORDER BY path`)
    expect(versionRelRows).toEqual([
      { path: 'version.relatedExhibitions', exhibitions_id: ex.id, publications_id: null },
      { path: 'version.relatedPublications', exhibitions_id: null, publications_id: pub.id },
    ])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // Roll back only HIY-118 (down).
    await cms.db.migrateDown()
    for (const table of ['artworks_rels', '_artworks_v_rels']) {
      const cols = await tableColumns(table)
      for (const col of NEW_REL_COLUMNS) {
        expect(cols).not.toContain(col)
      }
    }
    // Pre-existing genre relation survives; rolled-back relation paths leave zero orphan rows.
    const preservedRels = await rows(`SELECT path, taxonomy_terms_id FROM artworks_rels WHERE parent_id = 1`)
    expect(preservedRels).toEqual([{ path: 'genre', taxonomy_terms_id: term.id }])
    const versionOrphans = await rows(`SELECT path FROM _artworks_v_rels WHERE path IN ('version.relatedExhibitions', 'version.relatedPublications')`)
    expect(versionOrphans).toEqual([])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // Re-apply HIY-118 (re-up).
    await cms.db.migrate()
    for (const table of ['artworks_rels', '_artworks_v_rels']) {
      const cols = await tableColumns(table)
      const indexes = await tableIndexes(table)
      for (const col of NEW_REL_COLUMNS) {
        expect(cols).toContain(col)
        expect(indexes).toContain(`${table}_${col}_idx`)
      }
    }
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  })
})

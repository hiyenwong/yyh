import { sql } from '@payloadcms/db-sqlite'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import sharp from 'sharp'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('media_rights_optional'))
let cms: Payload
const rows = async (statement: string) =>
  (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]
const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))

beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

// Every table, as it is stored, except the table of images, the article tables (the article body merge
// migration that came later legitimately adds columns and backfills their search text), the autosave
// sandbox tables (e2e-only), and the list of migrations that have run. Media links into the article
// tables are still checked by references().
async function everythingBut(skip: string) {
  const tables = (await rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'media%' AND name NOT LIKE 'articles%' AND name NOT LIKE '\\_articles%' ESCAPE '\\' AND name NOT IN ('${skip}', 'payload_migrations', 'autosave_sandbox', 'autosave_sandbox_locales', '_autosave_sandbox_v', '_autosave_sandbox_v_locales') ORDER BY name`)).map(({ name }) => String(name))
  const content = Object.fromEntries(await Promise.all(tables.map(async (table) => [table, await rows(`SELECT * FROM "${table}" ORDER BY rowid`)])))
  const schema = await rows(`SELECT name, sql FROM sqlite_master WHERE tbl_name != '${skip}' AND tbl_name NOT LIKE '%autosave_sandbox%' AND name NOT LIKE '%autosave_sandbox%' AND sql IS NOT NULL ORDER BY name`)
  return { content, schema }
}

// Where other tables point at an image, and how many of those pointers are set.
async function references() {
  const found = await rows(`SELECT m.name AS tbl, f."from" AS col FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = 'media' ORDER BY 1, 2`)
  return Promise.all(found.map(async ({ tbl, col }) => ({
    tbl, col, set: (await rows(`SELECT COUNT(*) AS n FROM "${tbl}" WHERE "${col}" IS NOT NULL`))[0].n,
    ids: (await rows(`SELECT "${col}" AS id FROM "${tbl}" WHERE "${col}" IS NOT NULL ORDER BY rowid`)).map(({ id }) => id),
  })))
}

const mediaColumns = async () => Object.fromEntries((await rows(`PRAGMA table_info(media)`)).map((column) => [column.name, column]))

it('makes credit and copyright optional without touching a single reference, and can be undone', async () => {
  // 全部迁移先到位（应用配置与库结构一致），再靠记录簿技巧只回退/重跑本迁移。
  await cms.db.migrate()
  expect((await mediaColumns()).credit).toMatchObject({ notnull: 0 })
  const unapplyRights = () => run(`DELETE FROM payload_migrations WHERE name LIKE '%media_rights_optional'`)
  const rightsDueNext = () => run(`INSERT INTO payload_migrations (name, batch) VALUES ('${migrations[position].name}', (SELECT MAX(batch) + 1 FROM payload_migrations))`)

  const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#765' } }).png().toBuffer()
  const image = async (name: string) => (await cms.create({
    collection: 'media', locale: 'en', data: { alt: name, caption: `${name} caption`, credit: `${name} credit`, copyright: `${name} copyright` },
    file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length },
  })).id
  const [first, second, third] = [await image('first'), await image('second'), await image('third')]
  await cms.update({ collection: 'media', id: first, locale: 'zh', data: { alt: '第一张' } })
  const published = (collection: 'artworks' | 'exhibitions' | 'articles' | 'publications' | 'biographyEvents', draft: Record<string, unknown>) =>
    cms.create({ collection, draft: true, locale: 'en', data: draft as never })
  await published('artworks', { title: 'Work', images: [first, second], seo: { image: third } })
  await published('exhibitions', { title: 'Show', poster: first, gallery: [second, third] })
  await published('articles', { title: 'Essay', image: second })
  await published('publications', { title: 'Book', cover: first, gallery: [second], backCover: third })
  await published('biographyEvents', { title: 'Event', image: third })
  await cms.updateGlobal({ slug: 'homePage', data: { featuredPortrait: first, studioLogo: second } })
  await cms.updateGlobal({ slug: 'aboutPage', data: { portrait: third, photos: [first, second] } })

  const before = { rest: await everythingBut('media'), refs: await references(), media: await rows('SELECT * FROM media ORDER BY id'), locales: await rows('SELECT * FROM media_locales ORDER BY id') }
  expect(before.refs.reduce((total, { set }) => total + Number(set), 0)).toBeGreaterThanOrEqual(15)
  expect(before.locales).toHaveLength(4)

  await cms.db.migrate({ migrations: migrations.slice(0, position + 1) })
  const columns = await mediaColumns()
  expect(columns.credit).toMatchObject({ notnull: 0, dflt_value: null })
  expect(columns.copyright).toMatchObject({ notnull: 0, dflt_value: null })
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  expect(await everythingBut('media')).toEqual(before.rest)
  expect(await references()).toEqual(before.refs)
  expect(await rows('SELECT * FROM media_locales ORDER BY id')).toEqual(before.locales)
  expect(await rows('SELECT * FROM media ORDER BY id')).toEqual(before.media)
  expect((await rows('PRAGMA index_list(media)')).map(({ name }) => name).sort()).toEqual(
    ['media_created_at_idx', 'media_filename_idx', 'media_sizes_card_sizes_card_filename_idx', 'media_sizes_detail_sizes_detail_filename_idx', 'media_sizes_thumbnail_sizes_thumbnail_filename_idx', 'media_updated_at_idx'])

  // The image can now be saved, and read back, without rights information; rows that have it keep it.
  const bare = (await cms.create({ collection: 'media', locale: 'en', data: { alt: 'bare' }, file: { data, mimetype: 'image/png', name: 'bare.png', size: data.length } })).id
  expect(await cms.findByID({ collection: 'media', id: bare, locale: 'en' })).toMatchObject({ credit: null, copyright: null })
  await cms.update({ collection: 'media', id: bare, data: { credit: '' } })
  expect(await cms.findByID({ collection: 'media', id: first })).toMatchObject({ credit: 'first credit', copyright: 'first copyright' })
  await run(`UPDATE media SET copyright = NULL WHERE id = ${second}`)

  // Going back: no row or reference is lost, and an empty value replaces the one that is missing.
  await unapplyRights()
  await rightsDueNext()
  const warn = vi.spyOn(cms.logger, 'warn')
  await cms.db.migrateDown()
  expect(warn.mock.calls.flat().join('\n')).toContain('2 images have no credit or copyright')
  expect(await mediaColumns()).toMatchObject({ credit: { notnull: 1 }, copyright: { notnull: 1 } })
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  // (The image saved in between has a row of text of its own in media_locales.)
  const others = ({ tbl }: { tbl: unknown }) => tbl !== 'media_locales'
  expect((await references()).filter(others)).toEqual(before.refs.filter(others))
  const restored = await rows('SELECT id, credit, copyright FROM media ORDER BY id')
  expect(restored).toEqual([
    ...before.media.map(({ id, credit, copyright }) => ({ id, credit, copyright: id === second ? '' : copyright })),
    { id: bare, credit: '', copyright: '' },
  ])
  expect((await rows('SELECT COUNT(*) AS n FROM media_locales'))[0].n).toBe(5)

  // And forward again.
  await unapplyRights()
  await cms.db.migrate({ migrations: migrations.slice(0, position + 1) })
  expect(await mediaColumns()).toMatchObject({ credit: { notnull: 0 }, copyright: { notnull: 0 } })
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

// A run can stop after any statement: Payload applies the migration without a transaction. Each state below is
// what the database holds after such a stop, made by hand; the migration is then run again.
type Step = 'added' | 'copied' | 'dropped' | 'renamed'
const steps: Step[] = ['added', 'copied', 'dropped', 'renamed']
const names = ['credit', 'copyright'] as const
const ids = { one: 9001, two: 9002 }

const rowsOfMedia = () => rows('SELECT id, credit, copyright FROM media WHERE id >= 9000 ORDER BY id')
const expectedOf = (direction: 'up' | 'down') => [
  { id: ids.one, credit: 'Credit one', copyright: 'Rights one' },
  { id: ids.two, credit: direction === 'up' ? 'Credit \u201ctwo\u201d' : '', copyright: 'Rights two' },
]

// Replaces a column by one of the other kind, by hand, with the statements of the migration. "stop" leaves it half done.
async function replace(column: string, nullable: boolean, stop: Step) {
  const copy = `${column}_by_hand`
  await run(`ALTER TABLE media ADD ${copy} text${nullable ? '' : " NOT NULL DEFAULT ''"}`)
  if (stop === 'added') return
  await run(`UPDATE media SET ${copy} = COALESCE(${column}, ${nullable ? 'NULL' : "''"})`)
  if (stop === 'copied') return
  await run(`ALTER TABLE media DROP COLUMN ${column}`)
  if (stop === 'dropped') return
  await run(`ALTER TABLE media RENAME COLUMN ${copy} TO ${column}`)
}

// The database as before (up) or after (down) the migration, holding two images, with the migration due to run next.
async function start(direction: 'up' | 'down') {
  await run('DELETE FROM media WHERE id >= 9000')
  const nullable = direction === 'down'
  for (const column of names) {
    if ((await mediaColumns())[column].notnull === (nullable ? 1 : 0)) await replace(column, nullable, 'renamed')
  }
  await run(`INSERT INTO media (id, filename, credit, copyright) VALUES (${ids.one}, 'one.png', 'Credit one', 'Rights one'), (${ids.two}, 'two.png', 'Credit \u201ctwo\u201d', 'Rights two')`)
  if (direction === 'down') await run(`UPDATE media SET credit = NULL WHERE id = ${ids.two}`)
  // up runs a migration that is not recorded yet; down undoes the last recorded one, which has a batch of its own.
  await run(`DELETE FROM payload_migrations WHERE name LIKE '%media_rights_optional'`)
  if (direction === 'down') await run(`INSERT INTO payload_migrations (name, batch) VALUES ('${position < 0 ? '' : migrations[position].name}', (SELECT MAX(batch) + 1 FROM payload_migrations))`)
}

// What the migration itself would have done to one column before it stopped.
async function interrupt(direction: 'up' | 'down', column: typeof names[number], stop: Step) {
  const copy = direction === 'up' ? `${column}_next` : `${column}_previous`
  await run(`ALTER TABLE media ADD ${copy} text${direction === 'down' ? " NOT NULL DEFAULT ''" : ''}`)
  if (stop === 'added') return
  await run(`UPDATE media SET ${copy} = ${direction === 'up' ? column : `COALESCE(${column}, '')`}`)
  if (stop === 'copied') return
  await run(`ALTER TABLE media DROP COLUMN ${column}`)
  if (stop === 'dropped') return
  await run(`ALTER TABLE media RENAME COLUMN ${copy} TO ${column}`)
}

const shapeAfter = (direction: 'up' | 'down') => direction === 'up'
  ? { notnull: 0, dflt_value: null } : { notnull: 1, dflt_value: "''" }

describe.each(['up', 'down'] as const)('a %s run that stopped half way', (direction) => {
  const rerun = async () => {
    if (direction === 'up') await cms.db.migrate({ migrations: migrations.slice(0, position + 1) })
    else await cms.db.migrateDown()
  }
  const expectFinished = async () => {
    expect(await rowsOfMedia()).toEqual(expectedOf(direction))
    const columns = await mediaColumns()
    expect(Object.keys(columns).filter((name) => /_(next|previous|by_hand)$/.test(name))).toEqual([])
    expect(columns).toMatchObject({ credit: shapeAfter(direction), copyright: shapeAfter(direction) })
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  }

  it.each(steps.flatMap((step) => names.map((column) => [step, column] as const)))(
    'keeps every value when started again after %s for %s', async (step, column) => {
      await start(direction)
      await interrupt(direction, column, step)
      await rerun()
      await expectFinished()
    },
  )

  it('keeps every value when each column was left at another step', async () => {
    await start(direction)
    await interrupt(direction, 'credit', 'copied')
    await interrupt(direction, 'copyright', 'added')
    await rerun()
    await expectFinished()
  })

  it('does not trust a copy left by an earlier run that has another definition', async () => {
    await start(direction)
    // A copy of the other kind, with nothing in it.
    await run(`ALTER TABLE media ADD ${direction === 'up' ? 'credit_next' : 'credit_previous'} text${direction === 'up' ? " NOT NULL DEFAULT 'x'" : ''}`)
    await rerun()
    await expectFinished()
  })

  it.each([
    ['filling the copy', `CREATE TRIGGER stop_it BEFORE UPDATE ON media BEGIN SELECT RAISE(ABORT, 'injected failure'); END`, 'DROP TRIGGER stop_it'],
    ['dropping the old column', 'CREATE INDEX stop_it ON media (credit)', 'DROP INDEX stop_it'],
  ])('keeps every value after a failure in %s, once the cause is gone', async (_name, cause, remedy) => {
    await start(direction)
    await run(cause)
    try {
      await expect(rerun()).rejects.toThrow()
    } finally {
      await run(remedy)
    }
    await rerun()
    await expectFinished()
  })
})

// The old site keeps reading images while `payload migrate` runs (scripts/deploy.sh migrates before it restarts).
// Its connection has no busy timeout. The other connections below are separate processes: waiting for a lock
// blocks the whole process, so a lock held by this one could never be let go while the migration waits for it.
describe.each(['up', 'down'] as const)('a %s run next to the old site', (direction) => {
  const adapterDb = () => (cms.db as unknown as SQLiteAdapter).drizzle
  const migration = () => migrations[position]
  const apply = () => migration()[direction]({ db: adapterDb(), payload: cms, req: {} } as never)
  const databasePath = () => fileURLToPath(process.env.DATABASE_URL ?? '')
  const shape = async () => ({ columns: await rows('PRAGMA table_info(media)'), media: await rowsOfMedia() })
  // The migration leaves its waiting time on the connection until the migration is recorded; this connection is shared.
  afterEach(async () => { await run('PRAGMA busy_timeout = 0') })

  const child = (code: string, ...args: string[]) => {
    const process = spawn(globalThis.process.execPath, ['--no-warnings', '--input-type=module', '-e', code, databasePath(), ...args], { stdio: ['ignore', 'pipe', 'inherit'] })
    let output = ''
    process.stdout.on('data', (chunk) => { output += chunk })
    const ready = new Promise<void>((resolve) => process.stdout.on('data', () => resolve()))
    const closed = new Promise<string>((resolve) => process.on('close', () => resolve(output)))
    return { process, ready, closed }
  }
  const holder = `import { DatabaseSync } from 'node:sqlite'
    const db = new DatabaseSync(process.argv[1]); db.exec('BEGIN'); db.prepare('SELECT * FROM media LIMIT 1').get()
    console.log('ready'); await new Promise((r) => setTimeout(r, Number(process.argv[2]))); db.exec('ROLLBACK'); db.close()`
  const reader = `import { DatabaseSync } from 'node:sqlite'
    const db = new DatabaseSync(process.argv[1]); const found = { reads: 0, noColumn: 0, locked: 0, other: 0 }
    process.on('SIGTERM', () => { console.log(JSON.stringify(found)); process.exit(0) })
    console.log('ready')
    for (;;) {
      try { db.prepare('SELECT id, credit, copyright FROM media LIMIT 50').all(); found.reads++ }
      catch (error) { const m = String(error.message); if (/no such column/.test(m)) found.noColumn++; else if (/locked|busy/.test(m)) found.locked++; else found.other++ }
      await new Promise((r) => setTimeout(r, 1))
    }`

  it('waits for a reader to finish instead of failing', async () => {
    await start(direction)
    const lock = child(holder, '1500')
    await lock.ready
    const began = Date.now()
    try {
      await apply()
    } finally {
      await lock.closed
    }
    expect(Date.now() - began).toBeGreaterThan(900)
    expect(await rowsOfMedia()).toEqual(expectedOf(direction))
    expect(await mediaColumns()).toMatchObject({ credit: shapeAfter(direction), copyright: shapeAfter(direction) })
  })

  it('keeps its waiting time until the migration has been recorded', async () => {
    await start(direction)
    await apply()
    expect(((await rows('PRAGMA busy_timeout'))[0] as { timeout: number }).timeout).toBe(10_000)
  })

  it.each([
    ['filling the copy', `CREATE TRIGGER stop_it BEFORE UPDATE ON media BEGIN SELECT RAISE(ABORT, 'injected failure'); END`, 'DROP TRIGGER stop_it'],
    ['dropping the old column', 'CREATE INDEX stop_it ON media (credit)', 'DROP INDEX stop_it'],
    ['dropping the second column', 'CREATE INDEX stop_it ON media (copyright)', 'DROP INDEX stop_it'],
  ])('leaves nothing half done after a failure in %s', async (_name, cause, remedy) => {
    await start(direction)
    const before = await shape()
    await run(cause)
    try {
      await expect(apply()).rejects.toThrow()
      await run(remedy)
      expect(await shape()).toEqual(before)
    } finally {
      await run(remedy).catch(() => undefined)
    }
  })

  it('never lets the old site meet a missing column', async () => {
    await start(direction)
    const reading = child(reader)
    await reading.ready
    await new Promise((resolve) => setTimeout(resolve, 100))
    try {
      await apply()
    } finally {
      await new Promise((resolve) => setTimeout(resolve, 100))
      reading.process.kill('SIGTERM')
    }
    const found = JSON.parse((await reading.closed).split('\n').filter(Boolean).pop() ?? '{}') as { reads: number; noColumn: number; other: number }
    // A read can be refused for a moment while the change is committed; it must never see a column missing.
    expect(found.reads).toBeGreaterThan(0)
    expect(found.noColumn).toBe(0)
    expect(found.other).toBe(0)
    expect(await rowsOfMedia()).toEqual(expectedOf(direction))
  })

  it('can be run again once it has finished', async () => {
    await start(direction)
    await apply()
    await apply()
    expect(await rowsOfMedia()).toEqual(expectedOf(direction))
    expect(await mediaColumns()).toMatchObject({ credit: shapeAfter(direction), copyright: shapeAfter(direction) })
  })
})

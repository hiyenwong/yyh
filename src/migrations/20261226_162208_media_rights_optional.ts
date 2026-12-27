import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// Credit and copyright of an image become optional. SQLite cannot drop NOT NULL from a column, and the rebuild
// that Payload generates (create a copy of "media", drop the original, rename) depends on PRAGMA foreign_keys=OFF
// taking effect. It does only while no transaction is open; if migrations ever run inside one (the SQLite adapter's
// transactionOptions), dropping "media" would apply the ON DELETE actions of every table that points at it: set null
// on each reference, cascade on media_locales. This migration does not depend on that: "media" itself stays, each
// column is replaced by a nullable (or, going back, NOT NULL) one of the same name, and its values are copied over.
// No row is deleted or re-numbered, so every reference stays valid.
//
// The old site keeps reading images while this runs (scripts/deploy.sh migrates before it restarts the site), and
// Payload applies a migration without a transaction of its own, so every statement would commit by itself: a read
// at the wrong moment makes one of them fail with "database is locked", and a run that stops between dropping a
// column and renaming its replacement leaves the old site without that column until the migration is run again.
// So both columns are replaced inside one transaction, which succeeds or is undone as a whole, and the connection
// waits up to 10 seconds for locks instead of failing (see atomically). The old site's writes do not wait: while the
// transaction runs they fail at once. Its reads can be refused for up to about 10 seconds when other reads are slow
// and keep the migration waiting; nothing is left half done.
// A run that stopped half way before this was added can still be started again (see swap).

const columns = ['credit', 'copyright'] as const
type Db = MigrateUpArgs['db']

async function hasColumn(db: Db, name: string): Promise<boolean> {
  const found = (await db.all(sql`SELECT COUNT(*) AS total FROM pragma_table_info('media') WHERE name = ${name}`)) as { total: number }[]
  return found[0]?.total > 0
}

// Replaces the column by a copy of the given definition, filled from the old values. A run can stop after any
// statement and start again, so the state is read each time: the old column and the copy may exist together (then
// the copy is made anew and filled again before the old column goes), or only the copy (the old column is gone, the
// copy was filled before that and only needs its name).
// The old site's own writes to media do not wait for the transaction: they fail at once, so none is lost between the
// copy and the drop.
async function swap(db: Db, column: string, temporary: string, definition: string, copy: string): Promise<void> {
  const hasOld = await hasColumn(db, column)
  const hasCopy = await hasColumn(db, temporary)
  if (!hasOld && !hasCopy) throw new Error(`media has neither ${column} nor ${temporary}`)
  if (hasOld) {
    // A leftover copy is dropped rather than trusted: it may hold nothing, or have another definition.
    if (hasCopy) await db.run(sql.raw(`ALTER TABLE \`media\` DROP COLUMN \`${temporary}\`;`))
    await db.run(sql.raw(`ALTER TABLE \`media\` ADD \`${temporary}\` ${definition};`))
    await db.run(sql.raw(`UPDATE \`media\` SET \`${temporary}\` = ${copy.replaceAll('?', `\`${column}\``)};`))
    await db.run(sql.raw(`ALTER TABLE \`media\` DROP COLUMN \`${column}\`;`))
  }
  await db.run(sql.raw(`ALTER TABLE \`media\` RENAME COLUMN \`${temporary}\` TO \`${column}\`;`))
}

const busyMilliseconds = 10_000

// A migration receives adapter.drizzle, the one connection of the adapter, and Payload opens no transaction around
// it, so these statements all run on that connection (the SQLite client moves to another connection only when its
// own transaction() is used). BEGIN IMMEDIATE takes the write lock at once; waiting for it, and at the commit for
// readers to finish, is bounded by busy_timeout.
// The waiting time is not put back afterwards: Payload records the migration only after up has returned, and that
// write can be held up by a reader just the same. The command ends with the migration; a test that shares the
// connection puts it back itself.
// With transactionOptions set on the adapter, Payload would run the migration in a transaction of its own, on another
// connection, and BEGIN would fail ("cannot start a transaction within a transaction"). Then drop this wrapper and
// set busyTimeout on the adapter instead.
async function atomically(db: Db, work: () => Promise<void>): Promise<void> {
  await db.run(sql.raw(`PRAGMA busy_timeout = ${busyMilliseconds}`))
  await db.run(sql.raw('BEGIN IMMEDIATE'))
  try {
    await work()
    await db.run(sql.raw('COMMIT'))
  } catch (error) {
    await db.run(sql.raw('ROLLBACK')).catch(() => undefined)
    throw error
  }
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await atomically(db, async () => { for (const column of columns) await swap(db, column, `${column}_next`, 'text', '?') })
}

// Images saved without credit or copyright have no value to put back. They get an empty text, which the old
// schema accepts; the old admin form would ask for a real value the next time such an image is edited.
// The new columns carry DEFAULT '' (SQLite cannot add a NOT NULL column without a default).
export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  await atomically(db, async () => {
    // A run that stopped half way may have no column of the old name any more; its empty values were already replaced.
    const present = (await Promise.all(columns.map(async (column) => (await hasColumn(db, column)) ? column : undefined))).filter((column) => column)
    if (present.length) {
      const blank = (await db.all(sql.raw(`SELECT COUNT(*) AS total FROM \`media\` WHERE ${present.map((column) => `\`${column}\` IS NULL`).join(' OR ')}`))) as { total: number }[]
      if (blank[0]?.total) payload.logger.warn(`${blank[0].total} images have no credit or copyright; both are set to an empty text.`)
    }
    for (const column of columns) await swap(db, column, `${column}_previous`, `text NOT NULL DEFAULT ''`, `COALESCE(?, '')`)
  })
}

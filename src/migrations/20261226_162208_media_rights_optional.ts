import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// Credit and copyright of an image become optional. SQLite cannot drop NOT NULL from a column, and the rebuild
// that Payload generates (create a copy of "media", drop the original, rename) depends on PRAGMA foreign_keys=OFF
// taking effect. It does only while no transaction is open; if migrations ever run inside one (the SQLite adapter's
// transactionOptions), dropping "media" would apply the ON DELETE actions of every table that points at it: set null
// on each reference, cascade on media_locales. This migration does not depend on that: "media" itself stays, each
// column is replaced by a nullable (or, going back, NOT NULL) one of the same name, and its values are copied over.
// No row is deleted or re-numbered, so every reference stays valid. Payload applies a migration without a
// transaction, so a run that stopped half way can be started again (see swap).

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
// Not covered: the old app keeps running while this migrates (see scripts/deploy.sh). What it writes to the old
// column between the copy and the drop, a matter of milliseconds, is not carried over.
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

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const column of columns) await swap(db, column, `${column}_next`, 'text', '?')
}

// Images saved without credit or copyright have no value to put back. They get an empty text, which the old
// schema accepts; the old admin form would ask for a real value the next time such an image is edited.
// The new columns carry DEFAULT '' (SQLite cannot add a NOT NULL column without a default).
export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  // A run that stopped half way may have no column of the old name any more; its empty values were already replaced.
  const present = (await Promise.all(columns.map(async (column) => (await hasColumn(db, column)) ? column : undefined))).filter((column) => column)
  if (present.length) {
    const blank = (await db.all(sql.raw(`SELECT COUNT(*) AS total FROM \`media\` WHERE ${present.map((column) => `\`${column}\` IS NULL`).join(' OR ')}`))) as { total: number }[]
    if (blank[0]?.total) payload.logger.warn(`${blank[0].total} images have no credit or copyright; both are set to an empty text.`)
  }
  for (const column of columns) await swap(db, column, `${column}_previous`, `text NOT NULL DEFAULT ''`, `COALESCE(?, '')`)
}

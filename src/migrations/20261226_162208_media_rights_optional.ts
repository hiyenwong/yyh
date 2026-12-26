import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

// Credit and copyright of an image become optional. SQLite cannot drop NOT NULL from a column, and the rebuild
// that Payload generates (create a copy of "media", drop the original, rename) depends on PRAGMA foreign_keys=OFF
// taking effect. It does only while no transaction is open; if migrations ever run inside one (the SQLite adapter's
// transactionOptions), dropping "media" would apply the ON DELETE actions of every table that points at it: set null
// on each reference, cascade on media_locales. This migration does not depend on that: "media" itself stays, each
// column is replaced by a nullable (or, going back, NOT NULL) one of the same name, and its values are copied over.
// No row is deleted or re-numbered, so every reference stays valid. Each step checks first, so a run that stopped
// half way (Payload applies a migration without a transaction) can be started again.

const columns = ['credit', 'copyright'] as const
type Db = MigrateUpArgs['db']

async function hasColumn(db: Db, name: string): Promise<boolean> {
  const found = (await db.all(sql`SELECT COUNT(*) AS total FROM pragma_table_info('media') WHERE name = ${name}`)) as { total: number }[]
  return found[0]?.total > 0
}

// Replaces the column by an empty copy of the given definition, filled from the old values.
async function swap(db: Db, column: string, temporary: string, definition: string, copy: string): Promise<void> {
  if (await hasColumn(db, column) && !(await hasColumn(db, temporary))) {
    await db.run(sql.raw(`ALTER TABLE \`media\` ADD \`${temporary}\` ${definition};`))
    await db.run(sql.raw(`UPDATE \`media\` SET \`${temporary}\` = ${copy.replaceAll('?', `\`${column}\``)};`))
  }
  if (await hasColumn(db, temporary)) {
    if (await hasColumn(db, column)) await db.run(sql.raw(`ALTER TABLE \`media\` DROP COLUMN \`${column}\`;`))
    await db.run(sql.raw(`ALTER TABLE \`media\` RENAME COLUMN \`${temporary}\` TO \`${column}\`;`))
  }
}

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const column of columns) await swap(db, column, `${column}_next`, 'text', '?')
}

// Images saved without credit or copyright have no value to put back. They get an empty text, which the old
// schema accepts; the old admin form would ask for a real value the next time such an image is edited.
// The new columns carry DEFAULT '' (SQLite cannot add a NOT NULL column without a default).
export async function down({ db, payload }: MigrateDownArgs): Promise<void> {
  const blank = (await db.all(sql`SELECT COUNT(*) AS total FROM \`media\` WHERE \`credit\` IS NULL OR \`copyright\` IS NULL`)) as { total: number }[]
  if (blank[0]?.total) payload.logger.warn(`${blank[0].total} images have no credit or copyright; both are set to an empty text.`)
  for (const column of columns) await swap(db, column, `${column}_previous`, `text NOT NULL DEFAULT ''`, `COALESCE(?, '')`)
}

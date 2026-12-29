import { type MigrateDownArgs, type MigrateUpArgs, sql } from '@payloadcms/db-sqlite'
import { mergePreface, prefaceText } from '../lib/content/exhibition-preface.ts'
import { exhibitionState, studioToday } from '../lib/content/exhibition-status.ts'

const sources = [
  { table: 'exhibitions_locales', prefix: '' },
  { table: '_exhibitions_v_locales', prefix: 'version_' },
] as const

export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  await db.run(sql.raw('BEGIN IMMEDIATE'))
  try {
    // Preflight every locale of the live documents AND every historical draft before any write.
    const pending: { table: string; prefix: string; id: number; original: string | null; body: string | null; text: string }[] = []
    const errors: string[] = []
    // Current main has a UI-only status column. Audit any older persisted column if one exists;
    // a discrepancy is a human decision, never a reason to rewrite dates.
    for (const { table, prefix } of [{ table: 'exhibitions', prefix: '' }, { table: '_exhibitions_v', prefix: 'version_' }]) {
      const columns = await db.all<{ name: string }>(sql.raw(`PRAGMA table_info(${table})`))
      const status = `${prefix}exhibition_status`
      if (!columns.some(({ name }) => name === status)) continue
      const records = await db.all<{ id: number; status: string | null; startDate: string | null; endDate: string | null }>(sql.raw(
        `SELECT id, ${status} AS status, ${prefix}start_date AS startDate, ${prefix}end_date AS endDate FROM ${table}`,
      ))
      for (const row of records) {
        if (row.status == null || row.status === '') continue
        const inferred = exhibitionState(row, studioToday())
        if (row.status !== inferred) errors.push(`${table} id=${row.id}: manual status=${row.status}, date-derived=${inferred}; review status/date discrepancy without automatic date changes`)
      }
    }
    for (const { table, prefix } of sources) {
      const rows = await db.all<{ id: number; _parent_id: number; _locale: string; summary: unknown; body: string | null }>(sql.raw(
        `SELECT id, _parent_id, _locale, ${prefix}summary AS summary, ${prefix}body AS body FROM ${table}`,
      ))
      for (const row of rows) {
        try {
          if (!['en', 'zh'].includes(row._locale)) throw new Error(`Unrecognized exhibition locale ${row._locale}`)
          const body = mergePreface(row.summary, row.body == null ? null : JSON.parse(row.body))
          pending.push({ table, prefix, id: row.id, original: row.body, body: body == null ? null : JSON.stringify(body), text: prefaceText(body) })
        } catch (error) {
          errors.push(`${table} id=${row.id} parent=${row._parent_id} locale=${row._locale}: ${String(error)}`)
        }
      }
    }
    if (errors.length) throw new Error(`HIY-62 preflight stopped before writes; manual review required:\n${errors.join('\n')}`)
    payload.logger.info(`HIY-62 preflight passed: ${pending.length} exhibition locale/history rows; dates and publication states remain unchanged`)
    // No status, dates, relationships or summary are touched.
    for (const { table, prefix } of sources) {
      await db.run(sql.raw(`ALTER TABLE ${table} ADD ${prefix}original_body text`))
      await db.run(sql.raw(`ALTER TABLE ${table} ADD ${prefix}search_text text`))
    }
    for (const { table, prefix, id, original, body, text } of pending) {
      await db.run(sql`UPDATE ${sql.raw(table)} SET ${sql.raw(`${prefix}original_body`)} = ${original}, ${sql.raw(`${prefix}body`)} = ${body}, ${sql.raw(`${prefix}search_text`)} = ${text} WHERE id = ${id}`)
    }
    await db.run(sql.raw('COMMIT'))
  } catch (error) {
    await db.run(sql.raw('ROLLBACK')).catch(() => undefined)
    throw error
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Restoring a deployment uses its complete pre-deploy snapshot, never a lossy data rollback.
  const rows = await db.all<{ count: number }>(sql`SELECT (SELECT COUNT(*) FROM exhibitions_locales) + (SELECT COUNT(*) FROM _exhibitions_v_locales) AS count`)
  if (rows[0]?.count) throw new Error('HIY-62 rollback requires the full pre-deploy backup; stop writers and restore it instead of rerunning migration')
  for (const { table, prefix } of sources) {
    await db.run(sql.raw(`ALTER TABLE ${table} DROP COLUMN ${prefix}search_text`))
    await db.run(sql.raw(`ALTER TABLE ${table} DROP COLUMN ${prefix}original_body`))
  }
}

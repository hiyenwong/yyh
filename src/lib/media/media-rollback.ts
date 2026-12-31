import type { CollectionAfterChangeHook, CollectionBeforeOperationHook, PayloadRequest } from 'payload'
import {
  adapterDatabasePath,
  evictSqliteClient,
  isDatabaseOrUnknownError,
  quoteIdent,
  sqliteTableName,
  verifyOnDisk,
  withSerializedWrite,
  writeTargetKey,
  type SqliteAdapterInternals,
} from '../payload/serialized-write'
import { parseNumericDocId } from './media-write-lock'

// Non-transactional SQLite compensation rollback for `media` writes (HIY-73 phase 2B).
// Reuses HIY-78's `src/lib/payload/serialized-write.ts` for process-wide mutex serialization,
// SQLite client eviction, and independent read-only `@libsql/client` disk verification.
//
// When SQLite runs without an outer transaction (`!hadTransaction`), `db.updateOne` / `db.create`
// auto-commits before `afterChange` (including bilingual second writes in `savePairedLanguage`).
// If a later step throws, Payload's patched `rollbackFileTx` invokes the registered rollback hook
// before cleaning up newly uploaded files, restoring exact `media` + `media_locales` rows (or
// deleting a newly created row) and verifying the restored state on disk.

type SqlRow = Record<string, unknown>

interface LibsqlExecuteResult {
  columns: string[]
  rows: SqlRow[]
}

interface LibsqlClientLike {
  closed?: boolean
  close?: () => void
  execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<LibsqlExecuteResult>
}

interface MediaRowSnapshot {
  mediaRow: SqlRow
  localeRows: SqlRow[]
}

type RollbackCallback = (error: unknown, info: { hadTransaction: boolean }) => Promise<boolean>

const rollbackContextKey = '__hiy73Rollback'
const createdIdContextKey = '__hiy73CreatedMediaId'
const preserveFilesContextKey = '__payloadPreserveCreatedFilesOnError'

function getSqliteClient(db: unknown): LibsqlClientLike | undefined {
  const client = (db as SqliteAdapterInternals | undefined)?.client
  return client && typeof client.execute === 'function' ? (client as unknown as LibsqlClientLike) : undefined
}

function hasFileDatabase(db: unknown): boolean {
  const url = (db as SqliteAdapterInternals | undefined)?.clientConfig?.url ?? process.env.DATABASE_URL
  return Boolean(url && url.startsWith('file:'))
}

function toPlainRows(result: LibsqlExecuteResult): SqlRow[] {
  return result.rows.map((row) => Object.fromEntries(result.columns.map((col) => [col, row[col] ?? null])))
}

function sameRow(a: SqlRow | undefined, b: SqlRow | undefined): boolean {
  if (!a || !b) return a === b
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => a[key] === b[key])
}

function sameLocaleRows(a: SqlRow[], b: SqlRow[]): boolean {
  if (a.length !== b.length) return false
  return a.every((row, index) => sameRow(row, b[index]))
}

async function readSnapshot(client: LibsqlClientLike, mediaTable: string, localesTable: string, id: number): Promise<MediaRowSnapshot | null> {
  const mediaRes = await client.execute({ sql: `SELECT * FROM ${quoteIdent(mediaTable)} WHERE id = ?`, args: [id] })
  const mediaRows = toPlainRows(mediaRes)
  if (!mediaRows.length) return null
  const localesRes = await client.execute({ sql: `SELECT * FROM ${quoteIdent(localesTable)} WHERE _parent_id = ? ORDER BY id`, args: [id] })
  return { mediaRow: mediaRows[0], localeRows: toPlainRows(localesRes) }
}

async function restoreUpdateSnapshot(
  req: PayloadRequest,
  id: number,
  snapshot: MediaRowSnapshot,
  error: unknown,
): Promise<boolean> {
  if (!getSqliteClient(req.payload.db)) return false
  const mediaTable = sqliteTableName(req.payload.db, 'media')
  const localesTable = `${mediaTable}_locales`
  const targetKey = writeTargetKey({ collection: 'media', id })
  try {
    return await withSerializedWrite(targetKey, async () => {
      if (isDatabaseOrUnknownError(error)) {
        await evictSqliteClient(req.payload, 'media_update_compensation', targetKey)
      }
      const client = getSqliteClient(req.payload.db)
      if (!client) throw new Error('SQLite client unavailable for media rollback compensation')
      const current = await readSnapshot(client, mediaTable, localesTable, id)
      if (!current) throw new Error(`Media row ${id} disappeared before rollback compensation`)
      const mediaChanged = !sameRow(current.mediaRow, snapshot.mediaRow)
      const localesChanged = !sameLocaleRows(current.localeRows, snapshot.localeRows)
      if (!mediaChanged && !localesChanged) return false

      if (mediaChanged) {
        const updateCols = Object.keys(snapshot.mediaRow).filter((col) => col !== 'id')
        const assignments = updateCols.map((col) => `${quoteIdent(col)} = ?`).join(', ')
        const values = [...updateCols.map((col) => snapshot.mediaRow[col] ?? null), id]
        await client.execute({ sql: `UPDATE ${quoteIdent(mediaTable)} SET ${assignments} WHERE id = ?`, args: values })
      }

      if (localesChanged) {
        const beforeByLocale = new Map(snapshot.localeRows.map((row) => [String(row._locale), row]))
        const currentByLocale = new Map(current.localeRows.map((row) => [String(row._locale), row]))
        const allLocales = new Set([...beforeByLocale.keys(), ...currentByLocale.keys()])
        for (const locale of allLocales) {
          const prev = beforeByLocale.get(locale)
          const curr = currentByLocale.get(locale)
          if (sameRow(prev, curr)) continue
          if (curr) {
            await client.execute({
              sql: `DELETE FROM ${quoteIdent(localesTable)} WHERE _parent_id = ? AND _locale = ?`,
              args: [id, locale],
            })
          }
          if (prev) {
            const cols = Object.keys(prev)
            const colList = cols.map(quoteIdent).join(', ')
            const placeholders = cols.map(() => '?').join(', ')
            await client.execute({
              sql: `INSERT INTO ${quoteIdent(localesTable)} (${colList}) VALUES (${placeholders})`,
              args: cols.map((col) => prev[col] ?? null),
            })
          }
        }
      }

      if (hasFileDatabase(req.payload.db)) {
        await verifyOnDisk(
          `media/${id} rollback compensation`,
          [async (reader) => {
            const verifiedMedia = await reader.get(`SELECT * FROM ${quoteIdent(mediaTable)} WHERE id = ?`, [id])
            if (!verifiedMedia) return `media row ${id} missing after rollback`
            for (const [col, expected] of Object.entries(snapshot.mediaRow)) {
              if ((verifiedMedia[col] ?? null) !== expected) return `media.${col} mismatch after rollback`
            }
            const verifiedLocales = await reader.all(`SELECT * FROM ${quoteIdent(localesTable)} WHERE _parent_id = ? ORDER BY id`, [id])
            if (verifiedLocales.length !== snapshot.localeRows.length) return `media_locales count mismatch for ${id} after rollback`
            for (let i = 0; i < snapshot.localeRows.length; i++) {
              for (const [col, expected] of Object.entries(snapshot.localeRows[i])) {
                if ((verifiedLocales[i][col] ?? null) !== expected) return `media_locales[${i}].${col} mismatch for ${id} after rollback`
              }
            }
            return null
          }],
          { dbPath: adapterDatabasePath(req.payload.db), logger: req.payload.logger, target: targetKey },
        )
      }
      return false
    }, req)
  } catch (compErr) {
    ;(req.context as Record<string, unknown>)[preserveFilesContextKey] = true
    req.payload.logger.error({
      component: 'hiy73-media-rollback',
      hiy73Event: 'HIY73_MEDIA_COMPENSATION_FAILED',
      mediaId: id,
      operation: 'update',
      err: compErr,
      msg: `[HIY-73] HIY73_MEDIA_COMPENSATION_FAILED: failed to restore media/${id} after downstream error; preserving newly uploaded files to avoid broken DB references.`,
    })
    return true
  }
}

async function compensateFailedCreate(req: PayloadRequest, id: number, error: unknown): Promise<boolean> {
  if (!getSqliteClient(req.payload.db)) return false
  const mediaTable = sqliteTableName(req.payload.db, 'media')
  const localesTable = `${mediaTable}_locales`
  const targetKey = writeTargetKey({ collection: 'media', id })
  try {
    return await withSerializedWrite(targetKey, async () => {
      if (isDatabaseOrUnknownError(error)) {
        await evictSqliteClient(req.payload, 'media_create_compensation', targetKey)
      }
      const client = getSqliteClient(req.payload.db)
      if (!client) throw new Error('SQLite client unavailable for media create compensation')
      await client.execute({ sql: `DELETE FROM ${quoteIdent(localesTable)} WHERE _parent_id = ?`, args: [id] })
      await client.execute({ sql: `DELETE FROM ${quoteIdent(mediaTable)} WHERE id = ?`, args: [id] })
      if (hasFileDatabase(req.payload.db)) {
        await verifyOnDisk(
          `media/${id} create rollback compensation`,
          [async (reader) => {
            const verified = await reader.get(`SELECT id FROM ${quoteIdent(mediaTable)} WHERE id = ?`, [id])
            return verified ? `media row ${id} still present on disk after create rollback` : null
          }],
          { dbPath: adapterDatabasePath(req.payload.db), logger: req.payload.logger, target: targetKey },
        )
      }
      return false
    }, req)
  } catch (compErr) {
    ;(req.context as Record<string, unknown>)[preserveFilesContextKey] = true
    req.payload.logger.error({
      component: 'hiy73-media-rollback',
      hiy73Event: 'HIY73_MEDIA_COMPENSATION_FAILED',
      mediaId: id,
      operation: 'create',
      err: compErr,
      msg: `[HIY-73] HIY73_MEDIA_COMPENSATION_FAILED: failed to delete media/${id} after downstream create error; preserving newly uploaded files.`,
    })
    return true
  }
}

function hasActiveTransaction(req: PayloadRequest): boolean {
  const txID = req.transactionID
  return Boolean(txID && !(txID instanceof Promise))
}

export const captureMediaRollbackSnapshot: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (req.context.isPairWrite || req.context.isMediaCompensation || hasActiveTransaction(req)) return args
  const context = req.context as Record<string, unknown>

  if (operation === 'create') {
    const rollback: RollbackCallback = async (error, { hadTransaction }) => {
      if (hadTransaction) return false
      const createdId = parseNumericDocId(context[createdIdContextKey])
      if (createdId === undefined) return false
      return compensateFailedCreate(req, createdId, error)
    }
    context[rollbackContextKey] = rollback
    return args
  }

  if (operation === 'update' || operation === 'updateByID') {
    const id = parseNumericDocId((args as { id?: unknown }).id)
    if (id === undefined) return args
    const client = getSqliteClient(req.payload.db)
    if (!client) return args
    const mediaTable = sqliteTableName(req.payload.db, 'media')
    const localesTable = `${mediaTable}_locales`
    const snapshot = await readSnapshot(client, mediaTable, localesTable, id)
    if (!snapshot) return args
    const rollback: RollbackCallback = async (error, { hadTransaction }) => {
      if (hadTransaction) return false
      return restoreUpdateSnapshot(req, id, snapshot, error)
    }
    context[rollbackContextKey] = rollback
  }

  return args
}

export const recordCreatedMediaId: CollectionAfterChangeHook = ({ doc, operation, req }) => {
  if (operation === 'create' && !req.context.isPairWrite && !req.context.isMediaCompensation && doc?.id !== undefined) {
    ;(req.context as Record<string, unknown>)[createdIdContextKey] = doc.id
  }
  return doc
}

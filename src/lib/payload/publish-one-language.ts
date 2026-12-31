import type { AfterErrorHook, CollectionAfterChangeHook, CollectionBeforeOperationHook, CollectionSlug, Field, GlobalAfterChangeHook, GlobalBeforeOperationHook, GlobalSlug, PayloadRequest, Where } from 'payload'
import { localizedPaths } from '../../fields/language-pair'
import { asLanguage, otherLanguage, plainValue, readPath, sameValue, writePath } from '../content/languages'
import {
  adapterDatabasePath, evictSqliteClient, holdWriteLock, isDatabaseOrUnknownError, logHiy78Alert,
  quoteIdent, releaseWriteLock, sqliteBaseName, sqliteTableName, verifyOnDisk, writeTargetKey,
  type DiskCheck, type SqliteAdapterInternals,
} from './serialized-write'

type Doc = Record<string, unknown>
// A collection record is told apart by its ID; a global has none.
type Target = { collection: CollectionSlug } | { global: GlobalSlug }
type Before = { id: number | null; language: string; record: Doc | null }

// "Publish only this language" saves the public record from the last version marked published, to fill the other
// language. That version can be older than the public record, or already deleted when more than the version limit
// of drafts were saved after it, and a taken-down record leaves nothing to fill from. The other language is then
// wrong for visitors. So the public record is read first and the other language is put back as it was, in the
// public record and in the published version this save creates.
// It serves the quotes and the home page: both have one status for the two languages.

// What this save is about to replace, when it is "publish only one language" on one record.
export function publicBeforeOf(req: PayloadRequest): Before | undefined {
  return req.context.publicBefore as Before | undefined
}

// The text a visitor will read in the other language after this save: what is public now, or nothing.
export function keptPublicValue(before: Before, path: string): unknown {
  const kept = otherLanguage(asLanguage(before.language))
  if (before.record?._status !== 'published') return null
  return readPath(before.record, `${path}.${kept}`) ?? null
}

const recordId = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined
}

const targetOf = (target: Target): { slug: string; id?: never } => ({ slug: 'collection' in target ? target.collection : target.global })

// The public record as the database holds it, with every language.
function readRecord(req: PayloadRequest, target: Target, id: number | null): Promise<Doc | null> {
  return ('collection' in target
    ? req.payload.db.findOne({ collection: target.collection, locale: 'all', req, where: { id: { equals: id } } })
    : req.payload.db.findGlobal({ slug: target.global, locale: 'all', req })) as Promise<Doc | null>
}

function writeRecord(req: PayloadRequest, target: Target, id: number | null, data: Doc, locale: string): Promise<unknown> {
  return 'collection' in target
    ? req.payload.db.updateOne({ collection: target.collection, id: id as number, data, locale, req, returning: false })
    : req.payload.db.updateGlobal({ slug: target.global, data, req, returning: false })
}

const snakeCase = (value: string): string => value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()

function versionsTable(db: SqliteAdapterInternals, slug: string): string | undefined {
  const key = `_${snakeCase(slug)}${db.versionsSuffix ?? '_v'}`
  return db.tableNameMap ? db.tableNameMap.get(key) : key
}

async function sweepConnection(req: PayloadRequest, db: SqliteAdapterInternals): Promise<unknown> {
  const transactionID = (req as PayloadRequest & { transactionID?: Promise<string> }).transactionID
  const session = transactionID ? await transactionID : undefined
  return (session && db.sessions?.[session]?.db) || db.drizzle
}

// "Publish only this language" writes the new published version and the snapshot of the draft it replaced
// within the same millisecond. Payload clears `latest` on older rows only when their timestamp is strictly
// older, so on a tie the published version stays `latest` alongside the snapshot. Draft reads filter on
// `latest` alone and then return the published row: the other language's draft looks like its public text.
// Keep `latest` only on the newest snapshot row — the true draft carrier, chosen by version id, never by
// timestamp comparison. Idempotent: no row changes when Payload already leaves a single latest row, and a
// no-op by construction on adapters without these internals or once an upgraded Payload fixes the sweep.
async function sweepStaleLatest(req: PayloadRequest, target: Target, id: number | null): Promise<void> {
  const db = req.payload.db as unknown as SqliteAdapterInternals
  if (typeof db.execute !== 'function' || !db.drizzle) return
  const table = versionsTable(db, targetOf(target).slug)
  if (!table) return
  const scope = 'collection' in target && id !== null ? ` AND parent_id = ${id}` : ''
  await db.execute({
    drizzle: await sweepConnection(req, db),
    raw: `UPDATE "${table}" SET latest = 0 WHERE latest = 1 AND id != (SELECT id FROM "${table}" WHERE snapshot = 1${scope} ORDER BY id DESC LIMIT 1)${scope}`,
  })
}

export function publishOneLanguage(target: Target, fixedPaths?: string[]): {
  beforeOperation: CollectionBeforeOperationHook & GlobalBeforeOperationHook
  afterChange: CollectionAfterChangeHook & GlobalAfterChangeHook
  // Registered last in afterChange, after the pair-language save: ends the write lock.
  releaseLock: CollectionAfterChangeHook & GlobalAfterChangeHook
  // Collections only (globals have no afterError hook); a watchdog + releaseLockOnError backstop globals.
  afterErrorHook: AfterErrorHook
} {
  const isCollection = 'collection' in target
  return {
    beforeOperation: async ({ args, operation, req }) => {
      const { id: rawId, overrideAccess, publishSpecificLocale } = args as { id?: unknown; overrideAccess?: boolean; publishSpecificLocale?: string }
      const id = isCollection ? recordId(rawId) : null
      // Anything else is left to Payload, which answers it as it always did.
      if (operation !== 'update' || id === undefined) return args
      // Nested paired-language writes already run inside the outer request's write lock; never re-acquire (would deadlock).
      if (req.context.isPairWrite) return args
      // A request that must pass the access check and has no user is refused by Payload afterwards: nothing is locked or read for it.
      if (!req.user && overrideAccess !== true) return args
      // HIY-78 / HIY-93: hold the per-record write lock across all authenticated updates (draft saves,
      // full publishes, and single-language publishes) so baseline checks, writes, corrections and
      // independent on-disk verification share a single serialized boundary.
      const lockTarget = isCollection ? { collection: target.collection, id: id as number } : { global: target.global }
      const release = await holdWriteLock(req, lockTarget)
      if (!publishSpecificLocale) return args
      try {
        const record = await readRecord(req, target, id)
        req.context.publicBefore = { id, language: publishSpecificLocale, record } satisfies Before
        // The page's answer says whether the other language still has a text that is not public.
        req.context.pairPublicBefore = record ?? undefined
      } catch (err) {
        if (isDatabaseOrUnknownError(err)) {
          await evictSqliteClient(req.payload, 'publish_one_language_before_operation', writeTargetKey(lockTarget)).catch(() => undefined)
        }
        release()
        throw err
      }
      return args
    },
    afterChange: async (args) => {
      const { doc, req } = args
      const operation = 'operation' in args ? args.operation : 'update'
      const before = publicBeforeOf(req)
      if (operation !== 'update' || !before || (isCollection && before.id !== Number(doc.id))) return doc
      // Gone before anything is written, so a save that follows on the same request starts clean.
      delete req.context.publicBefore
      const publishedLocale = asLanguage(before.language)
      const kept = otherLanguage(publishedLocale)
      const fields = ('collection' in args ? args.collection?.fields : args.global?.fields) ?? []
      const paths = fixedPaths ?? localizedPaths(fields)
      const sharedDiskFields = collectSharedDiskFields(fields)
      const id = isCollection ? before.id : null
      const lockTarget = isCollection ? { collection: target.collection, id: id as number } : { global: target.global }
      const targetKey = writeTargetKey(lockTarget)
      // The latest draft snapshot before the corrections: publishing one language must not clobber it.
      let preDraft: { id: number; values: Record<string, unknown> } | null
      try {
        preDraft = await latestDraftSnapshot(req, target, id, kept, paths)
      } catch (err) {
        if (isDatabaseOrUnknownError(err)) {
          await evictSqliteClient(req.payload, 'publish_one_language_predraft', targetKey).catch(() => undefined)
        }
        releaseWriteLock(req)
        throw err
      }
      const correct = async (): Promise<{ localized: Record<string, unknown>; shared: Record<string, unknown> }> => {
        // The read is part of the attempt, so a failed read is retried and put back like a failed write.
        const now = await readRecord(req, target, id)
        // The database replaces the languages of a text it is given, so each text goes in with both of its languages.
        const data = paths.reduce<Doc>((result, path) =>
          writePath(result, path, { ...((readPath(now, path) ?? {}) as Doc), [kept]: keptPublicValue(before, path) }), {})
        await writeRecord(req, target, id, data, kept)
        await fixLatestPublishedVersion(req, target, id, data, kept)
        await sweepStaleLatest(req, target, id)
        return {
          localized: Object.fromEntries(paths.map((path) => [path, readPath(now, `${path}.${publishedLocale}`) ?? null])),
          shared: Object.fromEntries(sharedDiskFields.map((field) => [field.path, plainValue(readPath(now, field.path))])),
        }
      }
      // Correct, then read the decisive rows back on an independent connection (HIY-78).
      // Before any retry, evict the potentially poisoned SQLite client so the retry runs on a brand-new connection.
      let failure: unknown
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const expected = await correct()
          await verifyPublishOnDisk(req, target, id, before, publishedLocale, kept, paths, expected.localized, sharedDiskFields, expected.shared, preDraft, targetKey)
          failure = undefined
          break
        } catch (err) {
          failure = err
          if (attempt === 0) {
            logHiy78Alert(
              req.payload.logger,
              'warn',
              'HIY78_WRITE_RETRY',
              { flow: 'publish-one-language', target: targetKey, attempt: attempt + 1, err },
              `Retrying publish-one-language for ${targetKey} on a freshly evicted SQLite client.`,
            )
            await evictSqliteClient(req.payload, 'publish_one_language_retry', targetKey)
          } else {
            logHiy78Alert(
              req.payload.logger,
              'error',
              'HIY78_WRITE_RETRY_EXHAUSTED',
              { flow: 'publish-one-language', target: targetKey, attempts: 2, err },
              `Publish-one-language for ${targetKey} failed after retry on fresh connection.`,
            )
          }
        }
      }
      if (failure !== undefined) {
        await evictSqliteClient(req.payload, 'publish_one_language_putback', targetKey).catch(() => undefined)
        await putBack(req, target, before, kept, targetKey)
        // Release the write lock immediately before throwing (essential for Globals, which have no afterError hook).
        releaseWriteLock(req)
        throw failure
      }
      return doc
    },
    releaseLock: async (args) => {
      if (args.req.context.isPairWrite) return args.doc
      releaseWriteLock(args.req)
      return args.doc
    },
    afterErrorHook: async ({ error, req }) => {
      const before = publicBeforeOf(req)
      const targetKey = before && isCollection && before.id !== null
        ? writeTargetKey({ collection: target.collection, id: before.id })
        : targetOf(target).slug
      if (isDatabaseOrUnknownError(error)) {
        await evictSqliteClient(req.payload, 'publish_one_language_after_error', targetKey).catch(() => undefined)
        if (before) {
          delete req.context.publicBefore
          const kept = otherLanguage(asLanguage(before.language))
          await putBack(req, target, before, kept, targetKey)
        }
      }
      releaseWriteLock(req)
    },
  }
}

// The latest snapshot row (the draft carrier) for the kept language, before this flow's corrections.
async function latestDraftSnapshot(req: PayloadRequest, target: Target, id: number | null, kept: string, paths: string[]): Promise<{ id: number; values: Record<string, unknown> } | null> {
  const options = { limit: 1, locale: 'all' as const, req, sort: '-updatedAt' as const }
  const { docs: [row] } = 'collection' in target
    ? await req.payload.db.findVersions({
        ...options, collection: target.collection,
        where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }, { snapshot: { equals: true } }] },
      })
    : await req.payload.db.findGlobalVersions({
        ...options, global: target.global,
        where: { and: [{ latest: { equals: true } }, { snapshot: { equals: true } }] },
      })
  if (!row) return null
  const version = (row.version ?? {}) as Doc
  return { id: Number(row.id), values: Object.fromEntries(paths.map((path) => [path, readPath(version, `${path}.${kept}`) ?? null])) }
}

type SharedDiskField =
  | { kind: 'column'; path: string; column: string }
  | { kind: 'rels'; path: string; relationColumn: string }

function collectSharedDiskFields(fields: Field[], prefix = ''): SharedDiskField[] {
  return fields.flatMap((field): SharedDiskField[] => {
    if (field.type === 'tabs') {
      return field.tabs.flatMap((tab) =>
        collectSharedDiskFields(tab.fields, 'name' in tab && tab.name ? `${prefix}${tab.name}.` : prefix))
    }
    if (field.type === 'row' || field.type === 'collapsible') {
      return collectSharedDiskFields(field.fields, prefix)
    }
    if (field.type === 'group' && 'name' in field && field.name) {
      return collectSharedDiskFields(field.fields, `${prefix}${field.name}.`)
    }
    const named = field as {
      name?: string; localized?: boolean; virtual?: unknown; hasMany?: boolean; relationTo?: string | string[]
      admin?: { hidden?: boolean; readOnly?: boolean }
    }
    if (!named.name || field.type === 'ui' || named.localized || named.virtual || named.admin?.hidden || named.admin?.readOnly || named.name.startsWith('_') || ['id', 'createdAt', 'updatedAt'].includes(named.name)) {
      return []
    }
    const path = `${prefix}${named.name}`
    const colBase = sqliteBaseName(path.replaceAll('.', '_'))
    if (field.type === 'relationship' || field.type === 'upload') {
      if (named.hasMany) {
        if (typeof named.relationTo !== 'string') return []
        return [{ kind: 'rels', path, relationColumn: `${sqliteBaseName(named.relationTo)}_id` }]
      }
      return [{ kind: 'column', path, column: `${colBase}_id` }]
    }
    return [{ kind: 'column', path, column: colBase }]
  })
}

// HIY-78: after the flow reports success, read the decisive rows back on a brand-new independent
// read-only connection. A missing or changed value means a write was silently lost — report it
// instead of answering success. This narrows the partial-failure window; it is not an atomic boundary.
async function verifyPublishOnDisk(
  req: PayloadRequest,
  target: Target,
  id: number | null,
  before: Before,
  publishedLocale: string,
  kept: string,
  paths: string[],
  expectedPublished: Record<string, unknown>,
  sharedFields: SharedDiskField[],
  expectedShared: Record<string, unknown>,
  preDraft: { id: number; values: Record<string, unknown> } | null,
  targetKey: string,
): Promise<void> {
  const adapter = req.payload.db as unknown as SqliteAdapterInternals
  const slug = targetOf(target).slug
  const base = sqliteTableName(adapter, sqliteBaseName(slug))
  const locales = `${base}_locales`
  const versions = sqliteTableName(adapter, `_${sqliteBaseName(slug)}_v`)
  const versionsLocales = `${versions}_locales`
  // Collection rows are keyed by id; a global has a single row.
  const parentId = 'collection' in target ? String(Number(id)) : `(SELECT id FROM ${quoteIdent(base)} LIMIT 1)`
  const versionParent = 'collection' in target ? `v.parent_id = ${parentId} AND ` : ''
  const checks: DiskCheck[] = []
  checks.push(async (db) => {
    const row = await db.get<{ value: unknown }>(`SELECT _status AS value FROM ${quoteIdent(base)} WHERE id = ${parentId}`)
    return row?.value === 'published' ? null : `public row _status is ${JSON.stringify(row?.value ?? null)}, expected "published"`
  })
  for (const path of paths) {
    const column = sqliteBaseName(path.replaceAll('.', '_'))
    checks.push(async (db) => {
      const row = await db.get<{ value: unknown }>(`SELECT ${quoteIdent(column)} AS value FROM ${quoteIdent(locales)} WHERE _locale = ? AND _parent_id = ${parentId}`, [publishedLocale])
      return sameValue(row?.value ?? null, expectedPublished[path] ?? null) ? null : `public ${path} (${publishedLocale}) on disk is ${JSON.stringify(row?.value ?? null)}`
    })
    checks.push(async (db) => {
      const row = await db.get<{ value: unknown }>(`SELECT ${quoteIdent(column)} AS value FROM ${quoteIdent(locales)} WHERE _locale = ? AND _parent_id = ${parentId}`, [kept])
      return sameValue(row?.value ?? null, keptPublicValue(before, path)) ? null : `public ${path} (${kept}) on disk is ${JSON.stringify(row?.value ?? null)}`
    })
    checks.push(async (db) => {
      const row = await db.get<{ value: unknown }>(
        `SELECT vl.${quoteIdent(`version_${column}`)} AS value FROM ${quoteIdent(versions)} v`
        + ` JOIN ${quoteIdent(versionsLocales)} vl ON vl._parent_id = v.id AND vl._locale = ?`
        + ` WHERE ${versionParent}v.version__status = 'published' AND (v.snapshot IS NULL OR v.snapshot = 0) ORDER BY v.id DESC LIMIT 1`,
        [kept],
      )
      return sameValue(row?.value ?? null, keptPublicValue(before, path)) ? null : `latest published version ${path} (${kept}) on disk is ${JSON.stringify(row?.value ?? null)}`
    })
  }
  const columnShared = sharedFields.filter((field): field is Extract<SharedDiskField, { kind: 'column' }> => field.kind === 'column')
  const relsShared = sharedFields.filter((field): field is Extract<SharedDiskField, { kind: 'rels' }> => field.kind === 'rels')
  if (columnShared.length) {
    checks.push(async (db) => {
      const columns = new Set((await db.all<{ name: string }>(`PRAGMA table_info(${quoteIdent(base)})`)).map((c) => c.name))
      const failures: string[] = []
      for (const field of columnShared) {
        if (!columns.has(field.column)) {
          failures.push(`expected shared column ${base}.${field.column} missing on disk`)
          continue
        }
        const row = await db.get<{ value: unknown }>(`SELECT ${quoteIdent(field.column)} AS value FROM ${quoteIdent(base)} WHERE id = ${parentId}`)
        if (!sameValue(row?.value ?? null, expectedShared[field.path] ?? null)) {
          failures.push(`public shared ${field.path} on disk is ${JSON.stringify(row?.value ?? null)}`)
        }
      }
      return failures.length ? failures.join('; ') : null
    })
  }
  if (relsShared.length) {
    const relsTable = sqliteTableName(adapter, `${sqliteBaseName(slug)}_rels`)
    checks.push(async (db) => {
      const columns = new Set((await db.all<{ name: string }>(`PRAGMA table_info(${quoteIdent(relsTable)})`)).map((c) => c.name))
      const failures: string[] = []
      for (const field of relsShared) {
        if (!columns.has(field.relationColumn)) {
          failures.push(`expected shared relation column ${relsTable}.${field.relationColumn} missing on disk`)
          continue
        }
        const rows = await db.all<{ value: unknown }>(
          `SELECT ${quoteIdent(field.relationColumn)} AS value FROM ${quoteIdent(relsTable)} WHERE parent_id = ${parentId} AND path = ? ORDER BY "order" ASC, id ASC`,
          [field.path],
        )
        const ids = rows.map((row) => row.value).filter((value) => value !== null && value !== undefined)
        if (!sameValue(ids, expectedShared[field.path] ?? null)) {
          failures.push(`public shared relation ${field.path} on disk is ${JSON.stringify(ids)}`)
        }
      }
      return failures.length ? failures.join('; ') : null
    })
  }
  if (preDraft) {
    checks.push(async (db) => {
      const failures: string[] = []
      for (const path of paths) {
        const column = sqliteBaseName(path.replaceAll('.', '_'))
        const row = await db.get<{ value: unknown }>(`SELECT ${quoteIdent(`version_${column}`)} AS value FROM ${quoteIdent(versionsLocales)} WHERE _parent_id = ? AND _locale = ?`, [preDraft.id, kept])
        if (!sameValue(row?.value ?? null, preDraft.values[path])) failures.push(`draft carrier ${path} (${kept}) changed on disk`)
      }
      return failures.length ? failures.join('; ') : null
    })
    checks.push(async (db) => {
      const rows = await db.all<{ snapshot: number | null }>(`SELECT v.snapshot AS snapshot FROM ${quoteIdent(versions)} v WHERE ${versionParent}v.latest = 1`)
      if (rows.length !== 1) return `expected exactly one latest version row, found ${rows.length}`
      return Number(rows[0].snapshot) === 1 ? null : 'the latest version row is not a draft snapshot'
    })
  }
  await verifyOnDisk(`publish one language of ${slug}${id === null ? '' : `/${id}`}`, checks, {
    dbPath: adapterDatabasePath(req.payload.db),
    logger: req.payload.logger,
    target: targetKey,
  })
}

// The published version this save created holds the same other-language texts, so restoring it later is safe.
// Its update time stays, and the draft versions are not touched.
async function fixLatestPublishedVersion(req: PayloadRequest, target: Target, parent: number | null, data: Doc, kept: string): Promise<void> {
  const { db } = req.payload
  const published: Where[] = [{ 'version._status': { equals: 'published' } }, { snapshot: { not_equals: true } }]
  const options = { limit: 1, locale: 'all', req, sort: '-updatedAt' }
  const { docs: [latest] } = 'collection' in target
    ? await db.findVersions<Doc>({ ...options, collection: target.collection, where: { and: [{ parent: { equals: parent } }, ...published] } })
    : await db.findGlobalVersions<Doc>({ ...options, global: target.global, where: { and: published } })
  if (!latest) return
  const versionData = { updatedAt: latest.updatedAt as string, version: data }
  if ('collection' in target) await db.updateVersion({ collection: target.collection, id: latest.id, locale: kept, req, returning: false, versionData })
  else await db.updateGlobalVersion({ global: target.global, id: latest.id, locale: kept, req, returning: false, versionData })
}

// When the correction cannot be written, the whole public record goes back to what it was before this save
// (every field and the status), so that publishing again starts from the right content. The error is still reported.
async function putBack(req: PayloadRequest, target: Target, before: Before, kept: string, targetKey: string): Promise<void> {
  if (!before.record) return
  const data = Object.fromEntries(Object.entries(before.record).filter(([key]) => key !== 'id'))
  try {
    await writeRecord(req, target, before.id, data, kept)
  } catch (err) {
    logHiy78Alert(
      req.payload.logger,
      'error',
      'HIY78_PUTBACK_FAILED',
      { target: targetKey, err },
      `Could not put the public ${targetOf(target).slug}${before.id === null ? '' : `/${before.id}`} back after a failed save.`,
    )
    await evictSqliteClient(req.payload, 'publish_one_language_putback_failed', targetKey).catch(() => undefined)
  }
}

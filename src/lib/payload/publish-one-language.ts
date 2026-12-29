import type { CollectionAfterChangeHook, CollectionBeforeOperationHook, CollectionSlug, GlobalAfterChangeHook, GlobalBeforeOperationHook, GlobalSlug, PayloadRequest, Where } from 'payload'
import { localizedPaths } from '../../fields/language-pair'
import { asLanguage, otherLanguage, readPath, writePath } from '../content/languages'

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

// The drizzle adapters keep these internals at runtime; anything else (or a future adapter without them)
// leaves the sweep a no-op, as does a Payload version that no longer mis-marks the rows.
type AdapterInternals = {
  drizzle?: unknown
  sessions?: Record<string, { db?: unknown } | undefined>
  execute?: (args: { drizzle?: unknown; raw?: string }) => Promise<unknown>
  tableNameMap?: Map<string, string>
  versionsSuffix?: string
}

const snakeCase = (value: string): string => value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()

function versionsTable(db: AdapterInternals, slug: string): string | undefined {
  const key = `_${snakeCase(slug)}${db.versionsSuffix ?? '_v'}`
  return db.tableNameMap ? db.tableNameMap.get(key) : key
}

async function sweepConnection(req: PayloadRequest, db: AdapterInternals): Promise<unknown> {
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
  const db = req.payload.db as unknown as AdapterInternals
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
} {
  const isCollection = 'collection' in target
  return {
    beforeOperation: async ({ args, operation, req }) => {
      const { id: rawId, overrideAccess, publishSpecificLocale } = args as { id?: unknown; overrideAccess?: boolean; publishSpecificLocale?: string }
      const id = isCollection ? recordId(rawId) : null
      // Anything else is left to Payload, which answers it as it always did.
      if (operation !== 'update' || !publishSpecificLocale || id === undefined) return args
      // A request that must pass the access check and has no user is refused by Payload afterwards: nothing is read for it.
      if (!req.user && overrideAccess !== true) return args
      const record = await readRecord(req, target, id)
      req.context.publicBefore = { id, language: publishSpecificLocale, record } satisfies Before
      // The page's answer says whether the other language still has a text that is not public.
      req.context.pairPublicBefore = record ?? undefined
      return args
    },
    afterChange: async (args) => {
      const { doc, req } = args
      const operation = 'operation' in args ? args.operation : 'update'
      const before = publicBeforeOf(req)
      if (operation !== 'update' || !before || (isCollection && before.id !== Number(doc.id))) return doc
      // Gone before anything is written, so a save that follows on the same request starts clean.
      delete req.context.publicBefore
      const kept = otherLanguage(asLanguage(before.language))
      const fields = ('collection' in args ? args.collection?.fields : args.global?.fields) ?? []
      const paths = fixedPaths ?? localizedPaths(fields)
      const id = isCollection ? before.id : null
      const correct = async (): Promise<void> => {
        // The read is part of the attempt, so a failed read is retried and put back like a failed write.
        const now = await readRecord(req, target, id)
        // The database replaces the languages of a text it is given, so each text goes in with both of its languages.
        const data = paths.reduce<Doc>((result, path) =>
          writePath(result, path, { ...((readPath(now, path) ?? {}) as Doc), [kept]: keptPublicValue(before, path) }), {})
        await writeRecord(req, target, id, data, kept)
        await fixLatestPublishedVersion(req, target, id, data, kept)
        await sweepStaleLatest(req, target, id)
      }
      try {
        try { await correct() } catch { await correct() }
      } catch (err) {
        await putBack(req, target, before, kept)
        throw err
      }
      return doc
    },
  }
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
async function putBack(req: PayloadRequest, target: Target, before: Before, kept: string): Promise<void> {
  if (!before.record) return
  const data = Object.fromEntries(Object.entries(before.record).filter(([key]) => key !== 'id'))
  try {
    await writeRecord(req, target, before.id, data, kept)
  } catch (err) {
    req.payload.logger.error({ err, msg: `Could not put the public ${targetOf(target).slug}${before.id === null ? '' : `/${before.id}`} back after a failed save.` })
  }
}

import type {
  CollectionBeforeOperationHook, CollectionSlug, Endpoint, GlobalSlug, PayloadRequest, SanitizedCollectionConfig, SanitizedGlobalConfig,
} from 'payload'
import { APIError, enforceMaxVersions, Locked, NotFound } from 'payload'
import { nestedRequest } from '../../fields/publishing'
import { adminMessage } from '../../i18n/admin'
import { assertCanManage } from '../../access/collections'
import { assertLockedHomeItems } from '../../globals/home-locks'
import {
  adapterDatabasePath, evictSqliteClient, isDatabaseOrUnknownError, quoteIdent, sqliteBaseName,
  verifyOnDisk, withSerializedWrite, writeTargetKey, type DiskCheck,
} from './serialized-write'

type Doc = Record<string, unknown>
// Payload keeps 100 versions when a configuration sets no limit.
const defaultMaxVersions = 100

// Restoring a version through Payload's own operation writes it to the public record, status included.
export const blockNativeRestore: CollectionBeforeOperationHook = ({ args, operation }) => {
  if (operation === 'restoreVersion') throw new APIError('Restore versions of this collection through /api/<collection>/versions/:id.', 400)
  return args
}

function requireUser(req: PayloadRequest, key: string): void {
  assertCanManage(req, key)
}

function idFrom(req: PayloadRequest): number {
  const id = Number(req.routeParams?.id)
  if (!Number.isSafeInteger(id)) throw new NotFound(req.t)
  return id
}

const lockedDocumentsSlug = 'payload-locked-documents'
const defaultLockSeconds = 300

// Payload does not export its lock check, so this repeats it, without deleting the lock: another editor who has the
// record open (and has not been idle past the lock time) keeps it, as they do for Payload's own save.
export async function refuseWhenLockedByAnother(req: PayloadRequest, slug: CollectionSlug, id: number): Promise<void> {
  const setting = req.payload.collections[slug].config.lockDocuments
  if (setting === false || !req.payload.collections[lockedDocumentsSlug as CollectionSlug]) return
  const { docs: [lock] } = await req.payload.db.find<{ updatedAt: string; user?: { value?: unknown } }>({
    collection: lockedDocumentsSlug as CollectionSlug, limit: 1, pagination: false, req, sort: '-updatedAt',
    where: { and: [{ 'document.relationTo': { equals: slug } }, { 'document.value': { equals: id } }] },
  })
  if (!lock) return
  const seconds = typeof setting === 'object' ? setting.duration : defaultLockSeconds
  const idle = Date.now() - new Date(lock.updatedAt).getTime()
  if (lock.user?.value !== req.user?.id && idle <= seconds * 1000) {
    throw new Locked(`Document with ID ${id} is currently locked by another user and cannot be updated.`)
  }
}

function noPublicVersion(req: PayloadRequest): APIError {
  return new APIError(adminMessage(req.i18n.language,
    'There is no published version to go back to.', '还没有已发布的版本，无法还原。'), 400)
}

// The public record is read from the database, so no hook adds fields that only the form uses. Its status
// field says whether visitors see it at all.
function snapshotOf(live: Doc, now: string): Doc {
  const rest = Object.fromEntries(Object.entries(live).filter(([key]) => key !== 'id'))
  return { ...rest, _status: 'published', updatedAt: now }
}

async function pruneCollection(req: PayloadRequest, config: SanitizedCollectionConfig, id: number): Promise<void> {
  const max = typeof config.versions === 'object' ? config.versions.maxPerDoc ?? defaultMaxVersions : defaultMaxVersions
  await enforceMaxVersions({ id, collection: config, max, payload: req.payload, req })
}

async function pruneGlobal(req: PayloadRequest, config: SanitizedGlobalConfig): Promise<void> {
  const max = typeof config.versions === 'object' ? config.versions.max ?? defaultMaxVersions : defaultMaxVersions
  await enforceMaxVersions({ global: config, max, payload: req.payload, req })
}

async function failed(req: PayloadRequest, what: string, targetKey: string, err: unknown): Promise<never> {
  if (isDatabaseOrUnknownError(err)) {
    await evictSqliteClient(req.payload, 'discard_or_restore_failure', targetKey).catch(() => undefined)
  }
  req.payload.logger.error({ err, msg: `Could not go back to the published version of ${what}.` })
  throw err
}

// HIY-78: read the decisive rows back on an independent connection, so a silently lost write is
// reported instead of an "updated successfully" answer.
function versionRowOnDisk(slug: CollectionSlug | GlobalSlug, parent: number | null, now: string): DiskCheck {
  const versions = quoteIdent(`_${sqliteBaseName(slug)}_v`)
  const scope = parent === null ? '' : ` AND parent_id = ${parent}`
  return async (db) => {
    const row = await db.get<{ count: number | bigint }>(`SELECT COUNT(*) AS count FROM ${versions} WHERE created_at = ?${scope}`, [now])
    return Number(row?.count ?? 0) > 0 ? null : `no version row stamped ${now}`
  }
}

function draftVersionOnDisk(slug: CollectionSlug | GlobalSlug, parent: number | null, now: string): DiskCheck {
  const versions = quoteIdent(`_${sqliteBaseName(slug)}_v`)
  const scope = parent === null ? '' : ` AND parent_id = ${parent}`
  return async (db) => {
    const row = await db.get<{ count: number | bigint }>(`SELECT COUNT(*) AS count FROM ${versions} WHERE version__status = 'draft' AND created_at = ?${scope}`, [now])
    return Number(row?.count ?? 0) > 0 ? null : `no draft version row stamped ${now}`
  }
}

function publicRowStampedOnDisk(slug: CollectionSlug | GlobalSlug, id: number | null, now: string): DiskCheck {
  const base = quoteIdent(sqliteBaseName(slug))
  const scope = id === null ? '' : ` AND id = ${id}`
  return async (db) => {
    const row = await db.get<{ value: unknown }>(`SELECT updated_at AS value FROM ${base} WHERE updated_at = ?${scope}`, [now])
    return row ? null : `no public row updated at ${now}`
  }
}

// "Go back to the published version": the public record keeps its text, and the editor opens on it. Payload's own
// button publishes the public text again, which also publishes the other language's draft. The order matters,
// because the database has no transaction here: the version comes first, so a failure leaves the page as it was;
// moving the update time comes second, and until then the page still says it has changes, so it can be tried again.
export function discardCollectionDraft(slug: CollectionSlug): Endpoint {
  return {
    path: '/:id/discard-draft', method: 'post',
    handler: async (req) => {
      requireUser(req, slug)
      const id = idFrom(req)
      const { db } = req.payload
      const live = await db.findOne({ collection: slug, locale: 'all', req, where: { id: { equals: id } } }) as Doc | null
      if (!live) throw new NotFound(req.t)
      await refuseWhenLockedByAnother(req, slug, id)
      if (live._status !== 'published') throw noPublicVersion(req)
      const now = new Date().toISOString()
      const targetKey = writeTargetKey({ collection: slug, id })
      await withSerializedWrite(targetKey, async () => {
        try {
          await db.createVersion({
            autosave: false, collectionSlug: slug, createdAt: now, updatedAt: now, parent: id, req, returning: false,
            versionData: snapshotOf(live, now) as never,
          })
          await db.updateOne({ collection: slug, id, data: { updatedAt: now }, req, returning: false })
          await pruneCollection(req, req.payload.collections[slug].config, id)
          await verifyOnDisk(`discard draft of ${slug}/${id}`, [versionRowOnDisk(slug, id, now), publicRowStampedOnDisk(slug, id, now)], {
            dbPath: adapterDatabasePath(req.payload.db),
            logger: req.payload.logger,
            target: targetKey,
          })
        } catch (err) {
          await failed(req, `${slug}/${id}`, targetKey, err)
        }
      }, req)
      const doc = await req.payload.findByID({
        collection: slug, id, draft: true, locale: req.locale, fallbackLocale: false, depth: 0, req: nestedRequest(req),
      })
      return Response.json({ doc, message: req.t('general:updatedSuccessfully') })
    },
  }
}

export function discardGlobalDraft(slug: GlobalSlug): Endpoint {
  return {
    path: '/discard-draft', method: 'post',
    handler: async (req) => {
      requireUser(req, slug)
      const { db } = req.payload
      const live = await db.findGlobal({ slug, locale: 'all', req }) as Doc | null
      if (!live || live._status !== 'published') throw noPublicVersion(req)
      if (slug === 'homePage') await assertLockedHomeItems(req, live, true)
      const now = new Date().toISOString()
      const targetKey = writeTargetKey({ global: slug })
      await withSerializedWrite(targetKey, async () => {
        try {
          await db.createGlobalVersion({
            autosave: false, createdAt: now, updatedAt: now, globalSlug: slug, req, returning: false,
            versionData: snapshotOf(live, now) as never,
          })
          await db.updateGlobal({ slug, data: { updatedAt: now }, req, returning: false })
          await pruneGlobal(req, req.payload.globals.config.find((global) => global.slug === slug) as SanitizedGlobalConfig)
          await verifyOnDisk(`discard draft of ${slug}`, [versionRowOnDisk(slug, null, now), publicRowStampedOnDisk(slug, null, now)], {
            dbPath: adapterDatabasePath(req.payload.db),
            logger: req.payload.logger,
            target: targetKey,
          })
        } catch (err) {
          await failed(req, slug, targetKey, err)
        }
      }, req)
      const doc = await req.payload.findGlobal({
        slug, draft: true, locale: req.locale, fallbackLocale: false, depth: 0, req: nestedRequest(req),
      })
      return Response.json({ doc, message: req.t('general:updatedSuccessfully') })
    },
  }
}

// Restoring a version of a record with one status creates a draft from it. Visitors see no change until an
// editor publishes it, and a record that is taken down stays down.
export function restoreCollectionVersionAsDraft(slug: CollectionSlug): Endpoint {
  return {
    path: '/versions/:id', method: 'post',
    handler: async (req) => {
      requireUser(req, slug)
      const id = idFrom(req)
      const { db } = req.payload
      const { docs: [chosen] } = await db.findVersions<Doc>({ collection: slug, limit: 1, locale: 'all', req, where: { id: { equals: id } } })
      if (!chosen) throw new NotFound(req.t)
      const parent = chosen.parent as number
      await refuseWhenLockedByAnother(req, slug, parent)
      const now = new Date().toISOString()
      const targetKey = writeTargetKey({ collection: slug, id: parent })
      await withSerializedWrite(targetKey, async () => {
        try {
          await db.createVersion({
            autosave: false, collectionSlug: slug, createdAt: now, updatedAt: now, parent, req, returning: false,
            versionData: { ...(chosen.version as Doc), _status: 'draft', updatedAt: now } as never,
          })
          await pruneCollection(req, req.payload.collections[slug].config, parent)
          await verifyOnDisk(`restore version of ${slug}/${parent}`, [draftVersionOnDisk(slug, parent, now)], {
            dbPath: adapterDatabasePath(req.payload.db),
            logger: req.payload.logger,
            target: targetKey,
          })
        } catch (err) {
          await failed(req, `${slug}/${parent}`, targetKey, err)
        }
      }, req)
      return Response.json({ doc: { id: parent }, message: adminMessage(req.i18n.language,
        'Restored as a draft. Check it, then publish it.', '已恢复为草稿。请检查后再发布。') })
    },
  }
}

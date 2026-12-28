import type { CollectionAfterChangeHook, CollectionBeforeOperationHook, CollectionSlug, PayloadRequest } from 'payload'
import { asLanguage, otherLanguage } from '../content/languages'

type Doc = Record<string, unknown>
type Before = { id: number; language: string; record: Doc | null }

// "Publish only this language" saves the public record from the last version marked published, to fill the other
// language. That version can be older than the public record, or already deleted when more than the version limit
// of drafts were saved after it, and a taken-down record leaves nothing to fill from. The other language is then
// wrong for visitors. So the public record is read first and the other language is put back as it was, in the
// public record and in the published version this save creates.
// (PR #5 does the same in src/fields/language-pair.ts; when the two meet, that version stays and these tests stay.)

// What this save is about to replace, when it is "publish only one language" on one record.
export function publicBeforeOf(req: PayloadRequest): Before | undefined {
  return req.context.publicBefore as Before | undefined
}

// The text a visitor will read in the other language after this save: what is public now, or nothing.
export function keptPublicValue(before: Before, path: string): unknown {
  const kept = otherLanguage(asLanguage(before.language))
  if (before.record?._status !== 'published') return null
  return ((before.record[path] ?? {}) as Doc)[kept] ?? null
}

const recordId = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : undefined
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined
}

export function publishOneLanguage(slug: CollectionSlug, paths: string[]): {
  beforeOperation: CollectionBeforeOperationHook
  afterChange: CollectionAfterChangeHook
} {
  return {
    beforeOperation: async ({ args, operation, req }) => {
      const { id: rawId, publishSpecificLocale } = args as { id?: unknown; publishSpecificLocale?: string }
      const id = recordId(rawId)
      // Anything else is left to Payload, which answers it as it always did.
      if (operation !== 'update' || !publishSpecificLocale || id === undefined || !req.user) return args
      const record = await req.payload.db.findOne({ collection: slug, locale: 'all', req, where: { id: { equals: id } } })
      req.context.publicBefore = { id, language: publishSpecificLocale, record: (record ?? null) as Doc | null } satisfies Before
      return args
    },
    afterChange: async ({ doc, operation, req }) => {
      const before = publicBeforeOf(req)
      if (operation !== 'update' || !before || before.id !== Number(doc.id)) return doc
      // Gone before anything is written, so a save that follows on the same request starts clean.
      delete req.context.publicBefore
      const kept = otherLanguage(asLanguage(before.language))
      const { db } = req.payload
      const withKept = (current: Doc | null, value: (path: string) => unknown): Doc =>
        Object.fromEntries(paths.map((path) => [path, { ...((current?.[path] ?? {}) as Doc), [kept]: value(path) }]))
      const correct = async (): Promise<void> => {
        // The read is part of the attempt, so a failed read is retried and put back like a failed write.
        const now = await db.findOne({ collection: slug, locale: 'all', req, where: { id: { equals: doc.id } } }) as Doc | null
        // The database replaces the languages of a text it is given, so each text goes in with both of its languages.
        const data = withKept(now, (path) => keptPublicValue(before, path))
        await db.updateOne({ collection: slug, id: doc.id, data, locale: kept, req, returning: false })
        await fixLatestPublishedVersion(req, slug, before.id, data, kept)
      }
      try {
        try { await correct() } catch { await correct() }
      } catch (err) {
        await putBack(req, slug, before, kept)
        throw err
      }
      return doc
    },
  }
}

// The published version this save created holds the same other-language texts, so restoring it later is safe.
// Its update time stays, and the draft versions are not touched.
async function fixLatestPublishedVersion(req: PayloadRequest, slug: CollectionSlug, parent: number, data: Doc, kept: string): Promise<void> {
  const { db } = req.payload
  const { docs: [latest] } = await db.findVersions<Doc>({
    collection: slug, limit: 1, locale: 'all', req, sort: '-updatedAt',
    where: { and: [{ parent: { equals: parent } }, { 'version._status': { equals: 'published' } }, { snapshot: { not_equals: true } }] },
  })
  if (!latest) return
  await db.updateVersion({
    collection: slug, id: latest.id, locale: kept, req, returning: false,
    versionData: { updatedAt: latest.updatedAt as string, version: data },
  })
}

// When the correction cannot be written, the whole public record goes back to what it was before this save
// (every field and the status), so that publishing again starts from the right content. The error is still reported.
async function putBack(req: PayloadRequest, slug: CollectionSlug, before: Before, kept: string): Promise<void> {
  if (!before.record) return
  const data = Object.fromEntries(Object.entries(before.record).filter(([key]) => key !== 'id'))
  try {
    await req.payload.db.updateOne({ collection: slug, id: before.id, data, locale: kept, req, returning: false })
  } catch (err) {
    req.payload.logger.error({ err, msg: `Could not put the public ${slug}/${before.id} back after a failed save.` })
  }
}

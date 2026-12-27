import type { CollectionAfterChangeHook, CollectionBeforeOperationHook, CollectionSlug } from 'payload'
import { asLanguage, otherLanguage } from '../content/languages'

type Doc = Record<string, unknown>
type Before = { language: string; record: Doc | null }

// "Publish only this language" saves the public record from the last version marked published, to fill the other
// language. That version can be older than the public record, or already deleted when more than the version limit
// of drafts were saved after it, and a taken-down record leaves nothing to fill from. The other language is then
// wrong for visitors. So the public record is read first and the other language is put back as it was.
// (PR #5 does the same in src/fields/language-pair.ts; when the two meet, that version stays and these tests stay.)
export function publishOneLanguage(slug: CollectionSlug, paths: string[]): {
  beforeOperation: CollectionBeforeOperationHook
  afterChange: CollectionAfterChangeHook
} {
  return {
    beforeOperation: async ({ args, operation, req }) => {
      const { id, publishSpecificLocale } = args as { id?: number | string; publishSpecificLocale?: string }
      if (operation !== 'update' || !publishSpecificLocale || id === undefined) return args
      const record = await req.payload.db.findOne({ collection: slug, locale: 'all', req, where: { id: { equals: id } } })
      req.context.publicBefore = { language: publishSpecificLocale, record: (record ?? null) as Doc | null } satisfies Before
      return args
    },
    afterChange: async ({ doc, req }) => {
      const before = req.context.publicBefore as Before | undefined
      if (!before) return doc
      const kept = otherLanguage(asLanguage(before.language))
      const wasPublic = before.record?._status === 'published'
      const { db } = req.payload
      const now = await db.findOne({ collection: slug, locale: 'all', req, where: { id: { equals: doc.id } } }) as Doc | null
      // The database replaces the languages of a text it is given, so each text goes in with both of its languages.
      const data = Object.fromEntries(paths.map((path) => {
        const current = (now?.[path] ?? {}) as Doc
        const publicBefore = (before.record?.[path] ?? {}) as Doc
        return [path, { ...current, [kept]: wasPublic ? publicBefore[kept] ?? null : null }]
      }))
      await db.updateOne({ collection: slug, id: doc.id, data, locale: kept, req, returning: false })
      return doc
    },
  }
}

import { Locked, ValidationError } from 'payload'
import type { CollectionBeforeOperationHook, CollectionSlug, PayloadRequest } from 'payload'
import { asLanguage, isBlank, readPath } from '../content/languages'

// Payload replaces the file of an image before its own field validation and document-lock check run
// (generateFileData deletes the old file and derived sizes first). A save that is refused there leaves
// the record pointing at nothing. These checks run in beforeOperation, before generateFileData, and
// refuse the same saves Payload would refuse anyway — only earlier, while the old files are still intact.
// Payload's own validation and lock check stay in place: this only narrows the window, it cannot close it.
const lockedDocumentsSlug = 'payload-locked-documents'

type UpdateArgs = { id?: unknown; data?: Record<string, unknown>; overrideLock?: boolean }

// The same read Payload's own lock check performs (checkDocumentLockStatus), so the answer matches:
// newest lock wins, an unexpired lock owned by someone else refuses with 423.
async function refuseLockedDocument(slug: CollectionSlug, id: number, args: UpdateArgs, req: PayloadRequest): Promise<void> {
  const { payload } = req
  if (!payload.collections?.[lockedDocumentsSlug]) return
  const lockDocuments = payload.collections[slug]?.config.lockDocuments
  if (lockDocuments === false || args.overrideLock) return
  const findLocks = (payload.db.findDocumentLocks ?? payload.db.find).bind(payload.db)
  const result = await findLocks({
    collection: lockedDocumentsSlug,
    limit: 1,
    pagination: false,
    req: payload.db.findDocumentLocks ? req : undefined,
    sort: '-updatedAt',
    where: {
      and: [
        { 'document.relationTo': { equals: slug } },
        { 'document.value': { equals: id } },
      ],
    },
  })
  const locked = result?.docs?.[0] as { updatedAt?: string; user?: { value?: unknown } } | undefined
  if (!locked) return
  const duration = typeof lockDocuments === 'object' ? lockDocuments.duration : 300
  const expired = Date.now() - new Date(locked.updatedAt ?? 0).getTime() > duration * 1000
  if (!expired && locked.user?.value !== req.user?.id) {
    throw new Locked(`Document with ID ${id} is currently locked by another user and cannot be modified.`)
  }
}

// The required alternative text, checked the way Payload's own validation checks it on an update, so a
// refusal here is never a save Payload would have accepted: for one language the resulting text must be
// there (sent, or saved when the request leaves it out); for locale=all only a language the request names.
function blankAltErrors(data: Record<string, unknown>, saved: Record<string, unknown>, locale: string, t: PayloadRequest['t']): { path: string; label: string; message: string }[] {
  const required = t('validation:required')
  const sent = data.alt
  if (locale === 'all') {
    if (sent === undefined) return []
    if (sent === null || typeof sent !== 'object') {
      return isBlank(sent) ? [{ path: 'alt', label: 'Alternative Text', message: required }] : []
    }
    return Object.entries(sent as Record<string, unknown>)
      .filter(([, value]) => isBlank(value))
      .map(([language]) => ({ path: 'alt', label: `Alternative Text (${language})`, message: required }))
  }
  const language = asLanguage(locale)
  const resulting = sent === undefined ? readPath(saved, `alt.${language}`) : sent
  return isBlank(resulting) ? [{ path: 'alt', label: 'Alternative Text', message: required }] : []
}

export const refuseMediaSaveBeforeUpload: CollectionBeforeOperationHook = async ({ args, collection, operation, req }) => {
  if (operation !== 'update' && operation !== 'updateByID') return args
  const rawId = (args as UpdateArgs).id
  const id = typeof rawId === 'number' ? rawId : typeof rawId === 'string' && /^\d+$/.test(rawId) ? Number(rawId) : undefined
  // An update without a user is left to Payload's access control, and a non-numeric or missing ID to
  // Payload's own answers, so an unauthenticated or unknown record gets exactly Payload's status.
  if (id === undefined || !Number.isSafeInteger(id) || !req.user) return args
  const saved = await req.payload.db.findOne({
    collection: collection.slug,
    locale: 'all',
    req,
    where: { id: { equals: id } },
  }) as Record<string, unknown> | null
  if (!saved) return args
  await refuseLockedDocument(collection.slug, id, args as UpdateArgs, req)
  const localization = req.payload.config.localization
  const locale = typeof req.locale === 'string' && req.locale ? req.locale : localization ? localization.defaultLocale : 'en'
  const errors = blankAltErrors((args as UpdateArgs).data ?? {}, saved, locale, req.t)
  if (errors.length) throw new ValidationError({ errors }, req.t)
  return args
}

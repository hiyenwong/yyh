import { Locked } from 'payload'
import type { CollectionBeforeOperationHook, CollectionSlug, PayloadRequest } from 'payload'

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

// Required alternative text is checked by refusePairedSaveBeforeUpload, which runs first
// and accounts for text kept from a newer language-pair save. Only the lock check remains here.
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
  return args
}

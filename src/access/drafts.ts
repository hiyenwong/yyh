import type { CollectionBeforeOperationHook, PayloadRequest } from 'payload'

type Subject = { collection?: { slug: string } | null; global?: { slug: string } | null }

// Non-boolean access filters fail closed here; this privilege must cover the
// resource's drafts, rather than merely permitting a filtered public read.
export async function mayReadDrafts(req: PayloadRequest, subject: Subject): Promise<boolean> {
  const config = subject.collection
    ? req.payload.config.collections.find((collection) => collection.slug === subject.collection?.slug)
    : req.payload.config.globals.find((global) => global.slug === subject.global?.slug)
  const access = config && ('readVersions' in config.access && config.access.readVersions || config.access.update)
  return Boolean(access && await access({ req }) === true)
}

// Payload admin requests draft:true even in read-only views. Applying a public
// status filter to the newest draft makes a published document disappear.
export const readPublishedForReaders: CollectionBeforeOperationHook = async ({ args, collection, operation, overrideAccess, req }) => {
  if (operation === 'read' && !overrideAccess && 'draft' in args && args.draft && !await mayReadDrafts(req, { collection })) {
    args.draft = false
  }
  return args
}

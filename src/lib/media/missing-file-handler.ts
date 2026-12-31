import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { headersWithCors } from 'payload'
import type { CollectionSlug, PayloadRequest, UploadConfig } from 'payload'

type UploadHandler = NonNullable<UploadConfig['handlers']>[number]
type UploadHandlerArgs = Parameters<UploadHandler>[1]

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 'ENOENT'
}

// Payload's getFileHandler skips database validation whenever access.read returns true, then turns
// every disk ENOENT into HTTP 500 + logger.error. Keep the hot path (file present on disk) at zero
// DB queries, return 404 + Cache-Control: no-store without error logging when the filename is no
// longer referenced in the database (replaced/cropped old files, deleted media, unknown paths), and
// fall through to Payload's 500 + logger.error when the database still references a missing file.
async function resolveMissingMediaFile(req: PayloadRequest, { doc, headers, params }: UploadHandlerArgs): Promise<Response | undefined> {
  const collectionConfig = req.payload.collections[params.collection as CollectionSlug]?.config
  const uploadConfig = collectionConfig?.upload
  if (!uploadConfig || typeof uploadConfig !== 'object' || !params.filename) return undefined

  const fileDir = uploadConfig.staticDir || params.collection
  const resolvedDir = path.resolve(fileDir)
  const filePath = path.resolve(resolvedDir, params.filename)
  if (!filePath.startsWith(resolvedDir + path.sep)) return undefined

  try {
    await fsPromises.stat(filePath)
    return undefined
  } catch (error) {
    if (!isEnoent(error)) return undefined
  }

  // If checkFileAccess already resolved a matching document, the DB still references this file.
  if (doc) return undefined

  const filenameConditions: Record<string, { equals: string }>[] = [
    { filename: { equals: params.filename } },
    ...(uploadConfig.imageSizes ?? []).map(({ name }) => ({
      [`sizes.${name}.filename`]: { equals: params.filename },
    })),
  ]

  const referenced = await req.payload.db.findOne({
    collection: params.collection as CollectionSlug,
    req,
    where: { or: filenameConditions },
  })
  if (referenced) return undefined

  const responseHeaders = new Headers(headers)
  responseHeaders.set('Cache-Control', 'no-store')
  return Response.json(
    { errors: [{ message: 'Not Found' }] },
    {
      status: 404,
      headers: headersWithCors({ headers: responseHeaders, req }),
    },
  )
}

// Payload 3.94.2 types upload.handlers as returning `Promise<Response> | Promise<void>` instead
// of `Promise<Response | void>`, while getFileHandler checks `customResponse instanceof Response`.
export const handleMissingMediaFile = resolveMissingMediaFile as UploadHandler

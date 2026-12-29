import { isDeepStrictEqual } from 'node:util'
import { getTranslation } from '@payloadcms/translations'
import { APIError, enforceMaxVersions, executeAccess, Forbidden, headersWithCors, parseParams } from 'payload'
import { assertCanManage } from '../../access/collections'
import type { CollectionSlug, Endpoint, RawParams, Where } from 'payload'
import { nestedRequest } from '../../fields/publishing'
import { refuseWhenLockedByAnother } from './discard-draft'

type Doc = Record<string, unknown>
// Only the first clause is inserted by Payload's UnpublishMany control. All user clauses,
// including identical status conditions further down or inside AND/OR, keep their meaning.
export function listWhere(where: Where): Where {
  const first = where.and?.[0]
  if (isDeepStrictEqual(first, { _status: { not_equals: 'draft' } })) {
    return { ...where, and: where.and!.slice(1) }
  }
  return where
}
const published = (doc: Doc | null) => doc?._status === 'published'
  || (typeof doc?._status === 'object' && doc._status !== null && Object.values(doc._status).includes('published'))
// Compare content independently of publication state and version bookkeeping.
const content = (doc: Doc) => Object.fromEntries(Object.entries(doc).filter(([key]) =>
  !['id', 'createdAt', 'updatedAt', '_status', 'publishedOnce'].includes(key)))

export function bulkUnpublish(slug: CollectionSlug): Endpoint {
  const endpoint: Endpoint = {
    path: '/', method: 'patch',
    handler: async (req) => {
      // Inspect a clone: the default handler must receive its original unread body.
      const data = req.headers.get('Content-Type')?.split(';')[0] === 'application/json'
        ? await (req as Request).clone().json().catch(() => undefined) : undefined
      const params = parseParams({ where: req.query.where, draft: req.query.draft } as RawParams)
      const config = req.payload.collections[slug].config
      if (!isDeepStrictEqual(data, { _status: 'draft' }) || !params.where || params.draft) {
        const fallback = config.endpoints && [...config.endpoints].reverse().find((item) => item.path === '/' && item.method === 'patch' && item !== endpoint)
        if (!fallback) throw new APIError('Default collection update endpoint missing.', 500)
        return fallback.handler(req)
      }
      assertCanManage(req, slug)
      const { payload } = req
      // Resolve the entire confirmed selection once, with the same draft/locale semantics
      // as the list. Neither the current page nor the native update limit caps the IDs.
      const targets = await payload.find({
        collection: slug, where: listWhere(params.where), draft: true, locale: req.locale,
        fallbackLocale: false, overrideAccess: false, pagination: false, limit: 0, depth: 0,
        req: nestedRequest(req),
      })
      const docs: Doc[] = []
      const errors: { id: number | string; message: string; isPublic: boolean }[] = []
      for (const target of targets.docs) {
        const id = target.id
        const request = () => nestedRequest(req)
        const live = () => payload.db.findOne({ collection: slug, locale: 'all', req: request(), where: { id: { equals: id } } }) as Promise<Doc | null>
        const newest = async () => (await payload.db.findVersions<Doc>({
          collection: slug, locale: 'all', limit: 1, pagination: false, sort: '-updatedAt', req: request(),
          where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
        })).docs[0]?.version as Doc | undefined
        const copy = async (original: Doc) => {
          // Millisecond ties must not let Payload's updateLatestVersion choose and
          // overwrite the original instead of this disposable safety copy.
          const previous = (await payload.db.findVersions<Doc>({ collection: slug, locale: 'all', limit: 1,
            pagination: false, sort: '-updatedAt', req: request(), where: { parent: { equals: id } } })).docs[0]
          const now = new Date(Math.max(Date.now(), new Date(String(previous?.updatedAt ?? 0)).getTime() + 1)).toISOString()
          await payload.db.createVersion({
            collectionSlug: slug, parent: id, autosave: false, createdAt: now, updatedAt: now, req: request(), returning: false,
            versionData: { ...original, _status: slug === 'quotes' ? 'draft' : { en: 'draft', zh: 'draft' }, updatedAt: now } as never,
          })
        }
        let original: Doc | undefined
        let failure: unknown
        let updated: Doc | undefined
        try {
          if (!published(await live())) continue
          await refuseWhenLockedByAnother(req, slug, Number(id))
          const access = await executeAccess({ req: request(), id, data: { _status: 'draft' } }, config.access.update)
          if (typeof access === 'object') {
            const allowed = await payload.find({ collection: slug, where: { and: [access, { id: { equals: id } }] }, draft: true,
              locale: req.locale, overrideAccess: false, pagination: false, depth: 0, req: request() })
            if (!allowed.docs.length) throw new Forbidden(req.t)
          }
          // Check per-record access before the low-level safety copy as well as at update.
          await payload.findByID({ collection: slug, id, draft: true, locale: req.locale, overrideAccess: false, req: request(), depth: 0 })
          original = await newest()
          if (!original) throw new Error('Latest version missing.')
          await copy(original)
          updated = await payload.update({
            collection: slug, id, data: { _status: 'draft' }, unpublishAllLocales: true,
            locale: req.locale as 'en' | 'zh' | undefined, overrideAccess: false, overrideLock: false, req: request(),
          }) as unknown as Doc
          if (published(await live())) throw new Error('A language is still published after unpublish.')
        } catch (err) {
          failure = err
        }
        // Payload can replace the latest version during unpublish, even on a failed write.
        // The original version stays in history; restore the editor's latest content when possible.
        if (original) {
          try {
            const after = await newest()
            if (!after || !isDeepStrictEqual(content(after), content(original))) await copy(original)
          } catch (err) { failure ??= err }
        }
        if (!failure && updated) {
          try {
            const max = typeof config.versions === 'object' ? config.versions.maxPerDoc ?? 100 : 100
            if (max > 0) await enforceMaxVersions({ id, collection: config, max, payload, req: request() })
          } catch (err) { failure = err }
        }
        if (failure) {
          payload.logger.error({ err: failure, collection: slug, id, msg: 'Could not bulk unpublish document.' })
          const publicError = failure instanceof APIError && failure.isPublic === true ? failure : null
          errors.push({ id, message: publicError ? publicError.message : 'Something went wrong.', isPublic: publicError !== null })
        } else if (updated) docs.push(updated)
      }
      const total = docs.length + errors.length
      const label = getTranslation(config.labels[(errors.length ? total : docs.length) === 1 ? 'singular' : 'plural'], req.i18n)
      const message = errors.length
        ? req.t('error:unableToUpdateCount', { count: errors.length, label, total })
        : req.t('general:updatedCountSuccessfully', { count: docs.length, label })
      return Response.json({ docs, errors, message }, { status: errors.length ? 400 : 200, headers: headersWithCors({ headers: new Headers(), req }) })
    },
  }
  return endpoint
}

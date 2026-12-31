import { APIError, Forbidden, type CollectionBeforeDeleteHook, type CollectionSlug, type Endpoint, type Field, type PayloadRequest } from 'payload'
import { publishedLanguages } from '../content/languages'

export type MediaUse = { resource: string; id?: number | string; versionId?: number | string; field: string; state: 'published' | 'draft' | 'historical' }
type Path = { path: string; rich: boolean }

export function mediaPaths(fields: Field[], parent = ''): Path[] {
  return fields.flatMap((field): Path[] => {
    if ('virtual' in field && field.virtual) return []
    const path = 'name' in field ? `${parent}${field.name}` : parent.replace(/\.$/, '')
    if (field.type === 'richText') return [{ path, rich: true }]
    if ((field.type === 'upload' || field.type === 'relationship') && field.relationTo === 'media') return [{ path, rich: false }]
    if (field.type === 'tabs') return field.tabs.flatMap((tab) => mediaPaths(tab.fields, 'name' in tab && tab.name ? `${parent}${tab.name}.` : parent))
    if ('fields' in field) return mediaPaths(field.fields, 'name' in field ? `${path}.` : parent)
    if (field.type === 'blocks') return field.blocks.flatMap((block) => mediaPaths(block.fields, `${path}.`))
    return []
  })
}

export function containsMedia(value: unknown, id: number | string, rich = true): boolean {
  if (Array.isArray(value)) return value.some((item) => containsMedia(item, id, rich))
  if (!value || typeof value !== 'object') return !rich && String(value) === String(id)
  const record = value as Record<string, unknown>
  if (rich && record.type === 'upload' && record.relationTo === 'media') return containsMedia(record.value, id, false)
  if (!rich && 'id' in record) return String(record.id) === String(id)
  return Object.values(record).some((item) => containsMedia(item, id, rich))
}

function at(value: unknown, parts: string[]): unknown {
  if (!parts.length) return value
  if (Array.isArray(value)) return value.map((item) => at(item, parts))
  return value && typeof value === 'object' ? at(Reflect.get(value, parts[0]), parts.slice(1)) : undefined
}

export async function mediaReferenceReport(req: PayloadRequest, id: number | string) {
  const blocking: MediaUse[] = [], historical: MediaUse[] = []
  const visit = (doc: Record<string, unknown>, paths: Path[], resource: string, state: MediaUse['state'], recordId?: number | string, versionId?: number | string) => {
    for (const field of paths) if (containsMedia(at(doc, field.path.split('.')), id, field.rich)) {
      (state === 'historical' ? historical : blocking).push({ resource, id: recordId, versionId, field: field.path, state })
    }
  }
  for (const config of req.payload.config.collections) {
    const paths = mediaPaths(config.fields)
    if (!paths.length || config.slug === 'media') continue
    const collection = config.slug as CollectionSlug
    for (const draft of config.versions ? [false, true] : [false]) {
      let page = 1, more = true
      while (more) {
        const result = await req.payload.find({ collection, draft, locale: 'all', fallbackLocale: false, depth: 0, page, limit: 100, overrideAccess: true, req })
        for (const doc of result.docs) if (draft || !config.versions || publishedLanguages(Reflect.get(doc, '_status')).length) visit(doc as unknown as Record<string, unknown>, paths, collection, draft ? 'draft' : 'published', doc.id)
        more = result.hasNextPage; page++
      }
    }
    if (config.versions) {
      let page = 1, more = true
      while (more) {
        const result = await req.payload.findVersions({ collection, locale: 'all', fallbackLocale: false, depth: 0, page, limit: 100, overrideAccess: true, req })
        for (const entry of result.docs) visit(entry.version as unknown as Record<string, unknown>, paths, collection, 'historical', entry.parent as number | string, entry.id)
        more = result.hasNextPage; page++
      }
    }
  }
  for (const config of req.payload.config.globals) {
    const paths = mediaPaths(config.fields)
    if (!paths.length) continue
    for (const draft of config.versions ? [false, true] : [false]) {
      const doc = await req.payload.findGlobal({ slug: config.slug, draft, locale: 'all', fallbackLocale: false, depth: 0, overrideAccess: true, req })
      visit(doc as unknown as Record<string, unknown>, paths, config.slug, draft ? 'draft' : 'published')
    }
    if (config.versions) {
      let page = 1, more = true
      while (more) {
        const result = await req.payload.findGlobalVersions({ slug: config.slug, locale: 'all', depth: 0, page, limit: 100, overrideAccess: true, req })
        for (const entry of result.docs) visit(entry.version as unknown as Record<string, unknown>, paths, config.slug, 'historical', undefined, entry.id)
        more = result.hasNextPage; page++
      }
    }
  }
  const unique = (uses: MediaUse[]) => [...new Map(uses.map((use) => [JSON.stringify(use), use])).values()]
  return { blocking: unique(blocking), historical: unique(historical) }
}

export const protectMediaReferences: CollectionBeforeDeleteHook = async ({ req, id }) => {
  const { blocking } = await mediaReferenceReport(req, id)
  if (blocking.length) throw new APIError(`Referenced by ${blocking.map((use) => `${use.resource}${use.id ? `/${use.id}` : ''} (${use.field}, ${use.state})`).join(', ')}.`, 409)
}
export const mediaReferencesEndpoint: Endpoint = {
  path: '/:id/references', method: 'get', handler: async (req) => {
    if (req.user?.role !== 'admin') throw new Forbidden(req.t)
    const id = Number(req.routeParams?.id)
    if (!Number.isSafeInteger(id)) throw new APIError('Not Found', 404)
    await req.payload.findByID({ collection: 'media', id, depth: 0, overrideAccess: true, req })
    return Response.json(await mediaReferenceReport(req, id))
  },
}

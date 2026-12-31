import { APIError, type GlobalBeforeValidateHook, type PayloadRequest } from 'payload'
import { canManage } from '../access/collections'
import { publishedLanguages } from '../lib/content/languages'
import { selectedIds } from '../lib/content/home-selection'
import { nestedRequest } from '../fields/publishing'
import { adminMessage } from '../i18n/admin'

export const homeRelationships = {
  featuredArtwork: 'artworks', figureWorks: 'artworks', abstractWorks: 'artworks', landscapeWorks: 'artworks', otherWorks: 'artworks',
  featuredExhibitions: 'exhibitions', quotes: 'quotes',
} as const

export async function assertLockedHomeItems(req: PayloadRequest, data: Record<string, unknown>, replacement = false) {
  if (req.user?.role !== 'editor') return data
  const previous = await req.payload.findGlobal({ slug: 'homePage', locale: 'all', draft: true, depth: 0, req: nestedRequest(req), overrideAccess: true })
  const missing: { field: string; id: number; index: number }[] = []
  for (const [field, collection] of Object.entries(homeRelationships)) {
    if ((!replacement && data[field] === undefined) || canManage(req.user, collection)) continue
    const ids = selectedIds(Reflect.get(previous, field))
    if (!ids.length) continue
    const { docs } = await req.payload.find({ collection, locale: 'all', draft: false, depth: 0, pagination: false, where: { id: { in: ids } }, req: nestedRequest(req), overrideAccess: true })
    const visible = new Set(docs.filter((doc) => publishedLanguages(doc._status).length).map((doc) => doc.id))
    const submitted = selectedIds(data[field])
    ids.forEach((id, index) => { if (!visible.has(id) && !submitted.includes(id)) missing.push({ field, id, index }) })
  }
  if (missing.length) throw new APIError(adminMessage(req.i18n.language,
    `Not saved: an item you cannot view is missing from the list (${missing.map(({ field, id }) => `${field} #${id}`).join(', ')}). Put it back or ask an admin.`,
    `没有保存：列表里少了你无权查看的条目（${missing.map(({ field, id }) => `${field} #${id}`).join('、')}）。请放回或联系管理员。`), 409, { locked: missing })
  return data
}

export const protectLockedHomeItems: GlobalBeforeValidateHook = ({ data, req }) => assertLockedHomeItems(req, data ?? {})

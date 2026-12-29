import { APIError, NotFound, type Endpoint, type GlobalBeforeChangeHook, type GlobalBeforeOperationHook } from 'payload'
import { adminMessage } from '../i18n/admin'
import { assertCanManage } from '../access/collections'
import { assertLockedHomeItems } from './home-locks'

// Taking the home page down would leave the site without a front page. Editors restore an
// earlier version instead.
// The draft the server saves for the other language when one language is published is its own request: it
// carries a flag in the request context, which only server code can set (a client cannot reach the context).
export const keepHomePublished: GlobalBeforeChangeHook = ({ data, req }) => {
  if (data._status !== 'draft' || String(req.query?.draft) === 'true' || req.payloadAPI === 'local' || req.context.isPairWrite === true) return data
  throw new APIError(adminMessage(req.i18n.language,
    'The home page cannot be unpublished. Restore an earlier version instead.',
    '首页不能撤回。如需改回以前的内容，请在“版本”中恢复旧版本。'), 400)
}

// Payload's own restore writes the version straight to the public page, status included, so
// restoring a draft would take the page offline. The endpoint below replaces it.
export const blockDirectRestore: GlobalBeforeOperationHook = ({ operation }) => {
  if (operation === 'restoreVersion') throw new APIError('Restore home page versions through /api/globals/homePage/versions/:id.', 400)
}

// Restoring creates a draft from the chosen version. Visitors see no change until it is published.
export const restoreHomeAsDraft: Endpoint = {
  path: '/versions/:id', method: 'post',
  handler: async (req) => {
    assertCanManage(req, 'homePage')
    const id = Number(req.routeParams?.id)
    if (!Number.isSafeInteger(id)) throw new NotFound(req.t)
    const { docs: [chosen] } = await req.payload.db.findGlobalVersions({ global: 'homePage', limit: 1, req, where: { id: { equals: id } } })
    if (!chosen) throw new NotFound(req.t)
    await assertLockedHomeItems(req, chosen.version as Record<string, unknown>, true)
    const now = new Date().toISOString()
    const doc = await req.payload.db.createGlobalVersion({
      autosave: false, createdAt: now, globalSlug: 'homePage', req, updatedAt: now,
      versionData: { ...chosen.version, _status: 'draft', updatedAt: now },
    })
    return Response.json({ doc: { id: doc?.id }, message: adminMessage(req.i18n.language,
      'Restored as a draft. Check the preview, then publish it.', '已恢复为草稿。请查看预览，确认后再发布。') })
  },
}

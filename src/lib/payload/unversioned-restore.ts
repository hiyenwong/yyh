import { getPayload, type SanitizedConfig } from 'payload'

type RestContext = { params: Promise<{ slug?: string[] }> }
type RestHandler = (request: Request, context: RestContext) => Promise<Response>

// Payload reads the version tables of a collection or global before it checks anything else. One
// without versions has no such tables, so POST /api/<collection>/versions/<id> and
// POST /api/globals/<global>/versions/<id> failed with a 500 for signed-in users. Such a request
// is answered like the matching GET: there are no versions.
export function rejectUnversionedRestore(handler: RestHandler, config: Promise<SanitizedConfig> | SanitizedConfig): RestHandler {
  return async (request, context) => {
    const parts = (await context.params).slug ?? []
    const isGlobal = parts[0] === 'globals'
    const [name, segment, id, ...rest] = isGlobal ? parts.slice(1) : parts
    if (segment === 'versions' && id !== undefined && rest.length === 0) {
      const resolved = await config
      const target = (isGlobal ? resolved.globals : resolved.collections).find(({ slug }) => slug === name)
      if (target && !target.versions) {
        const cms = await getPayload({ config: resolved })
        const { user } = await cms.auth({ headers: request.headers })
        if (user?.role !== 'admin') return Response.json({ errors: [{ message: 'Forbidden' }] }, { status: 403 })
        return Response.json({ errors: [{ message: 'Not Found' }] }, { status: 404 })
      }
    }
    return handler(request, context)
  }
}

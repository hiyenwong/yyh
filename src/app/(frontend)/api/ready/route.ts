import { READINESS_HEADER, readinessToken } from '../../../../lib/http/readiness'
import { getPayloadClient } from '../../../../lib/payload/server'

// Used only by the proxy: it reads the catalogue the pages read, so a missing or unreadable database is noticed before a page renders.
export async function GET(request: Request): Promise<Response> {
  if (request.headers.get(READINESS_HEADER) !== readinessToken()) return new Response(null, { status: 404 })
  try {
    const payload = await getPayloadClient()
    await payload.find({ collection: 'artworks', limit: 1, depth: 0 })
    return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    console.error('[readiness] catalogue read failed', error)
    return Response.json({ status: 'unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } })
  }
}

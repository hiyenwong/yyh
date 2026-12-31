import type { PayloadRequest } from 'payload'

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

// Payload custom REST endpoints do not always pre-populate req.data for JSON payloads.
// Prefer a non-empty req.data object; otherwise parse the JSON body when Content-Type is JSON
// (or omitted in direct Request calls) and fall back to an empty object on malformed payloads.
export async function readJsonBody(req: PayloadRequest): Promise<Record<string, unknown>> {
  if (isPlainRecord(req.data) && Object.keys(req.data).length > 0) {
    return req.data
  }
  const contentType = req.headers?.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (typeof req.json === 'function' && (!contentType || contentType === 'application/json' || contentType.endsWith('+json'))) {
    try {
      const parsed: unknown = await req.json()
      if (isPlainRecord(parsed)) return parsed
    } catch {
      return {}
    }
  }
  return isPlainRecord(req.data) ? req.data : {}
}

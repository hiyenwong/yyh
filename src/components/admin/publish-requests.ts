// What came of a request to publish or take down one language.
export type Outcome =
  | { kind: 'done' }
  // The server answered, and refused. It says why.
  | { kind: 'refused'; problem: string }
  // The request got no answer, so the server may or may not have done it.
  | { kind: 'lost' }

type ErrorBody = { errors?: { message?: string; data?: { errors?: { message: string }[] } }[] }

async function send(address: string, body: Record<string, string>): Promise<Response | undefined> {
  try {
    return await fetch(address, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    return undefined
  }
}

async function problemOf(response: Response, fallback: string): Promise<string> {
  const body: ErrorBody = await response.json().catch(() => ({}))
  return body.errors?.flatMap((error) => error.data?.errors?.map(({ message }) => message) ?? [error.message ?? '']).filter(Boolean).join(' ') || fallback
}

export async function requestStatus(address: string, status: 'published' | 'draft', fallback: string): Promise<Outcome> {
  const response = await send(address, { _status: status })
  if (!response) return { kind: 'lost' }
  return response.ok ? { kind: 'done' } : { kind: 'refused', problem: await problemOf(response, fallback) }
}

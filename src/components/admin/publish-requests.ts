// What came of a request to publish or take down one language.
export type Outcome =
  // The server did it. The time is the one in its answer: the draft as this request left it. A record with one status
  // marks its answer when the other language still has a draft that is not public (`_pairUnpublished`).
  | { kind: 'done'; updatedAt?: string; hasUnpublished: boolean }
  // The server answered, and refused. It says why.
  | { kind: 'refused'; problem: string; status?: number }
  // The request got no answer, so the server may or may not have done it.
  | { kind: 'lost' }

// A collection answers with `doc`, a global with `result`.
type Answered = { updatedAt?: unknown; _pairUnpublished?: unknown }
type AnswerBody = { doc?: Answered; result?: Answered }
type ErrorBody = { errors?: { message?: string; data?: { errors?: { message: string }[] } }[] }

export type RequestMethod = 'PATCH' | 'POST'

async function send(address: string, method: RequestMethod, body: Record<string, unknown>): Promise<Response | undefined> {
  try {
    return await fetch(address, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    return undefined
  }
}

// A gateway that fails, or a server that dies, answers with a status and no message of Payload's. It
// says nothing about what the server did, so it is told apart from a refusal that carries a reason.
const gatewayStatuses = new Set([502, 503, 504])

async function problemOf(response: Response): Promise<string | undefined> {
  const body: ErrorBody = await response.json().catch(() => ({}))
  const problem = body.errors?.flatMap((error) => error.data?.errors?.map(({ message }) => message) ?? [error.message ?? '']).filter(Boolean).join(' ')
  return problem || undefined
}

// A global is updated with POST, a record of a collection with PATCH. `extra` rides along with the status, as the form would send it.
export async function requestStatus(
  address: string, status: 'published' | 'draft', fallback: string, method: RequestMethod = 'PATCH', extra: Record<string, unknown> = {},
): Promise<Outcome> {
  const response = await send(address, method, { ...extra, _status: status })
  if (!response) return { kind: 'lost' }
  if (response.ok) {
    const body: AnswerBody = await response.json().catch(() => ({}))
    const answered = body.doc ?? body.result
    return { kind: 'done', updatedAt: typeof answered?.updatedAt === 'string' ? answered.updatedAt : undefined, hasUnpublished: Boolean(answered?._pairUnpublished) }
  }
  if (gatewayStatuses.has(response.status)) return { kind: 'lost' }
  const problem = await problemOf(response)
  if (response.status >= 500 && !problem) return { kind: 'lost' }
  return { kind: 'refused', problem: problem || fallback, status: response.status }
}

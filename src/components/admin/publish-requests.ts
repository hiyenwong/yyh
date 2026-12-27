// What came of a request to publish or take down one language.
export type Outcome =
  // The server did it. The time is the one in its answer: the draft as this request left it.
  | { kind: 'done'; updatedAt?: string }
  // The server answered, and refused. It says why.
  | { kind: 'refused'; problem: string }
  // The request got no answer, so the server may or may not have done it.
  | { kind: 'lost' }

type AnswerBody = { doc?: { updatedAt?: unknown } }
type ErrorBody = { errors?: { message?: string; data?: { errors?: { message: string }[] } }[] }

async function send(address: string, body: Record<string, string>): Promise<Response | undefined> {
  try {
    return await fetch(address, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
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

export async function requestStatus(address: string, status: 'published' | 'draft', fallback: string): Promise<Outcome> {
  const response = await send(address, { _status: status })
  if (!response) return { kind: 'lost' }
  if (response.ok) {
    const body: AnswerBody = await response.json().catch(() => ({}))
    return { kind: 'done', updatedAt: typeof body.doc?.updatedAt === 'string' ? body.doc.updatedAt : undefined }
  }
  if (gatewayStatuses.has(response.status)) return { kind: 'lost' }
  const problem = await problemOf(response)
  if (response.status >= 500 && !problem) return { kind: 'lost' }
  return { kind: 'refused', problem: problem || fallback }
}

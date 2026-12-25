import { createHash, randomBytes } from 'node:crypto'

export type Readiness = { ok: true } | { ok: false; reference: string }

interface Options {
  /** How long a healthy answer is reused. */
  okMs: number
  /** How long a failed answer is reused, kept short so recovery shows quickly. */
  failMs: number
  now?: () => number
  makeReference?: () => string
}

/** Header that lets the app call its own readiness route without using the public rate limit. */
export const READINESS_HEADER = 'x-readiness-token'

export function readinessToken(secret = process.env.PAYLOAD_SECRET ?? ''): string {
  return createHash('sha256').update(`readiness:${secret}`).digest('hex')
}

/** Remembers the last probe result so a page view costs at most one probe per interval. */
export function createReadinessGuard({ okMs, failMs, now = Date.now, makeReference = () => randomBytes(4).toString('hex') }: Options) {
  let settled: { result: Readiness; until: number } | undefined
  let running: Promise<Readiness> | undefined

  async function run(probe: () => Promise<void>): Promise<Readiness> {
    try {
      await probe()
      settled = { result: { ok: true }, until: now() + okMs }
    } catch (error) {
      const reference = makeReference()
      console.error(`[readiness] archive unavailable ref=${reference}`, error)
      settled = { result: { ok: false, reference }, until: now() + failMs }
    }
    return settled.result
  }

  return {
    check(probe: () => Promise<void>): Promise<Readiness> {
      if (settled && settled.until > now()) return Promise.resolve(settled.result)
      running ??= run(probe).finally(() => { running = undefined })
      return running
    },
  }
}

import { totp } from '../../src/lib/mfa/totp'

const STEP_MS = 30_000
// Generous next to one verification (a DB lookup and an HMAC), small next to a 30s step.
const MIN_REMAINING_MS = 5_000

// A code for the step before the current one, so that enrolling with it leaves the current
// step free for the login that follows. The product accepts current ±1, so this code is the
// oldest one still valid and dies at the next 30s boundary: when that boundary is close,
// wait for it first, otherwise it can pass between here and the verification.
export async function previousStepTotp(secret: string): Promise<string> {
  const remaining = STEP_MS - (Date.now() % STEP_MS)
  if (remaining < MIN_REMAINING_MS) await new Promise((resolve) => setTimeout(resolve, remaining + 50))
  return totp(secret, Date.now() - STEP_MS)
}

import type { Payload, PayloadRequest } from 'payload'
import type { ManageableKey } from '../../src/access/collection-keys'
import { loginEndpoint, verifyEndpoint } from '../../src/lib/mfa/endpoints'
import { totp } from '../../src/lib/mfa/totp'
import { beginTotpEnrollment, createUserWithPassword, findUserByEmail, verifyTotpEnrollment, type MfaUser } from '../../src/lib/mfa/users'
import { previousStepTotp } from './totp-step'

export interface EnrolledMfaAccount {
  user: MfaUser
  email: string
  password: string
  secret: string
  recoveryCodes: string[]
}

function mfaJsonRequest(payload: Payload, path: string, body: Record<string, unknown>): PayloadRequest {
  const webRequest = new Request(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return Object.assign(webRequest, { payload, user: null }) as unknown as PayloadRequest
}

function cookieToken(response: Response): string {
  const header = response.headers.get('set-cookie') ?? ''
  const match = header.match(/payload-token=([^;]+)/)
  if (!match) throw new Error(`MFA verify did not issue payload-token cookie: ${header}`)
  return match[1]
}

// Provisions a user with real PBKDF2 password hashing and real TOTP enrollment (zero backdoors).
// Enrolls using the -1 time step so the current 30s step is immediately available for real login.
export async function createEnrolledMfaUser(
  cms: Payload,
  input: { email: string; password: string; role: 'admin' | 'editor'; assignedCollections?: ManageableKey[] },
): Promise<EnrolledMfaAccount> {
  const created = await createUserWithPassword(cms, input)
  const { secret } = await beginTotpEnrollment(cms, created.id)
  const enrollment = await verifyTotpEnrollment(cms, created.id, await previousStepTotp(secret))
  if (enrollment.status !== 'activated') throw new Error(`MFA enrollment failed for ${input.email}: ${enrollment.status}`)
  const { codes } = enrollment
  const user = (await findUserByEmail(cms, input.email)) ?? created
  return { user, email: user.email, password: input.password, secret, recoveryCodes: codes }
}

// Executes the real 2-step MFA login (/api/users/mfa/login -> /api/users/mfa/verify) with a real TOTP code.
export async function loginEnrolledMfaUser(
  cms: Payload,
  account: Pick<EnrolledMfaAccount, 'email' | 'password' | 'secret'> & { recoveryCode?: string },
): Promise<{ token: string; user: MfaUser }> {
  const loginRes = await loginEndpoint(
    mfaJsonRequest(cms, '/api/users/mfa/login', { email: account.email, password: account.password }),
  )
  const loginBody = (await loginRes.json()) as { mfaRequired?: boolean; challenge?: string; error?: string }
  if (loginRes.status !== 200 || !loginBody.mfaRequired || !loginBody.challenge) {
    throw new Error(`MFA login failed (${loginRes.status}): ${JSON.stringify(loginBody)}`)
  }
  const code = account.recoveryCode ?? totp(account.secret, Date.now())
  const verifyRes = await verifyEndpoint(
    mfaJsonRequest(cms, '/api/users/mfa/verify', { challenge: loginBody.challenge, code }),
  )
  const verifyBody = (await verifyRes.json()) as { ok?: boolean; error?: string }
  if (verifyRes.status !== 200 || !verifyBody.ok) {
    throw new Error(`MFA verify failed (${verifyRes.status}): ${JSON.stringify(verifyBody)}`)
  }
  const user = await findUserByEmail(cms, account.email)
  if (!user) throw new Error(`User disappeared after MFA login: ${account.email}`)
  return { token: cookieToken(verifyRes), user }
}

// Convenience helper for integration tests that need an enrolled user + real MFA session token.
export async function createAndLoginMfaUser(
  cms: Payload,
  input: { email: string; password: string; role: 'admin' | 'editor'; assignedCollections?: ManageableKey[] },
): Promise<EnrolledMfaAccount & { token: string }> {
  const enrolled = await createEnrolledMfaUser(cms, input)
  const { token, user } = await loginEnrolledMfaUser(cms, enrolled)
  return { ...enrolled, user, token }
}

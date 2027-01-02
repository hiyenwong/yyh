import type { PayloadHandler, PayloadRequest } from 'payload'
import { toDataURL } from 'qrcode'
import { readJsonBody } from '../http/read-json-body'
import { beginTotpEnrollment, findUserByEmail, findUserById, issueSessionToken, readUserById, resetUserMfa, setUserPassword, verifyTotpEnrollment, verifyUserRecoveryCode, verifyUserTotp, type MfaUser } from './users'
import { verifyPassword } from './password'
import { isMfaTokenConsumed, markMfaTokenConsumed, signMfaToken, verifyMfaToken } from './token'
import { checkRateLimits, clientIp, codeLimiter, limiterKeys, loginLimiter, recordFailures, resetFailureKeys, resetPasswordLimiter } from './rate-limit'

// Error codes are stable strings; the bilingual admin UI renders localized copy for them,
// and error responses never reveal whether an account exists or which factor failed.
const json = (body: unknown, init?: ResponseInit) => Response.json(body, init)

function fail(status: number, code: string, extra?: Record<string, unknown>): Response {
  return json({ error: code, ...extra }, { status })
}

function mfaHeader(req: PayloadRequest): string | null {
  const header = req.headers.get('Authorization')
  return header?.startsWith('MFA ') ? header.slice(4).trim() : null
}

function requestIp(req: PayloadRequest): string {
  return clientIp(req.headers)
}

function sessionCookie(req: PayloadRequest, token: string, clear = false): string {
  const name = `${req.payload.config.cookiePrefix}-token`
  const auth = req.payload.collections['users']?.config.auth
  const sameSite = typeof auth?.cookies?.sameSite === 'string' ? auth.cookies.sameSite : 'Lax'
  const secure = auth?.cookies?.secure || sameSite === 'None'
  const base = `${name}=${clear ? '' : token}; Path=/; HttpOnly; SameSite=${sameSite}`
  return clear ? `${base}; Expires=${new Date(0).toUTCString()}` : `${base}; Max-Age=${req.payload.collections.users.config.auth.tokenExpiration}${secure ? '; Secure' : ''}`
}

// A failed query's own error lists its parameters (here the encrypted TOTP secret and the
// recovery code hashes), so only the underlying cause is safe to log.
function rootCause(error: unknown): unknown {
  return error instanceof Error && error.cause ? rootCause(error.cause) : error
}

const stringField = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export const loginEndpoint: PayloadHandler = async (req) => {
  const body = await readJsonBody(req)
  const email = stringField(body.email)
  const password = typeof body.password === 'string' ? body.password : ''
  const keys = limiterKeys('login', email, requestIp(req))
  const limited = checkRateLimits(keys, loginLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  const user = email ? await findUserByEmail(req.payload, email) : null
  if (!user || !verifyPassword(password, user.hash, user.salt)) {
    const decision = recordFailures(keys, loginLimiter)
    if (!decision.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: decision.retryAfterSeconds })
    return fail(401, 'INVALID_CREDENTIALS')
  }
  resetFailureKeys(keys)

  if (user.totpEnabled) {
    return json({ mfaRequired: true, challenge: signMfaToken('mfa-challenge', user.id, 300) })
  }
  return json({ mfaRequired: false, enrollmentToken: signMfaToken('mfa-enroll', user.id, 600) })
}

export const verifyEndpoint: PayloadHandler = async (req) => {
  const body = await readJsonBody(req)
  const challenge = stringField(body.challenge)
  const code = stringField(body.code)
  const claims = verifyMfaToken(challenge, 'mfa-challenge')
  if (!claims || isMfaTokenConsumed(claims.jti)) return fail(401, 'INVALID_CHALLENGE')

  const user = await findUserById(req.payload, claims.u)
  if (!user?.totpEnabled) return fail(401, 'INVALID_CHALLENGE')

  const keys = limiterKeys('code', String(user.id), requestIp(req))
  const limited = checkRateLimits(keys, codeLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  const ok = (await verifyUserTotp(req.payload, user, code)) || (await verifyUserRecoveryCode(req.payload, user, code))
  if (!ok) {
    const decision = recordFailures(keys, codeLimiter)
    if (!decision.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: decision.retryAfterSeconds })
    return fail(401, 'INVALID_CODE')
  }

  // Consume the challenge only after verification succeeds so a typo does not force re-entering credentials.
  if (!markMfaTokenConsumed(claims.jti)) return fail(401, 'INVALID_CHALLENGE')
  resetFailureKeys(keys)

  const token = issueSessionToken(req.payload, user)
  return json({ ok: true }, { headers: { 'Set-Cookie': sessionCookie(req, token) } })
}

// Enrollment is reachable only with the short-lived token from the password step, sent as
// Authorization: MFA <token>. A session cookie is never accepted: replacing an enrolled
// authenticator takes a reset by an admin or the ops CLI (HIY-137).
function enrollmentClaims(req: PayloadRequest) {
  const headerToken = mfaHeader(req)
  const claims = headerToken ? verifyMfaToken(headerToken, 'mfa-enroll') : null
  return claims && !isMfaTokenConsumed(claims.jti) ? claims : null
}

// The account an enrollment token may still act on: it must exist and not be enrolled yet.
async function enrollingAccount(req: PayloadRequest): Promise<{ user: MfaUser; jti: string } | null> {
  const claims = enrollmentClaims(req)
  if (!claims) return null
  const user = await readUserById(req.payload, claims.u)
  return user && !user.totpEnabled ? { user, jti: claims.jti } : null
}

export const enrollBeginEndpoint: PayloadHandler = async (req) => {
  const account = await enrollingAccount(req)
  if (!account) return fail(401, 'UNAUTHENTICATED')
  const keys = limiterKeys('enroll-begin', String(account.user.id), requestIp(req))
  const limited = checkRateLimits(keys, codeLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  const enrollment = await beginTotpEnrollment(req.payload, account.user.id)
  const qrDataUrl = await toDataURL(enrollment.otpauthUri, { margin: 1, width: 220 })
  return json({ secret: enrollment.secret, otpauthUri: enrollment.otpauthUri, qrDataUrl })
}

async function confirmEnrollment(req: PayloadRequest, code: string, account: { user: MfaUser; jti: string }): Promise<Response> {
  const keys = limiterKeys('enroll-verify', String(account.user.id), requestIp(req))
  const limited = checkRateLimits(keys, codeLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  const result = await verifyTotpEnrollment(req.payload, account.user.id, code)
  // Only a wrong code is a guess; nothing else may use up the account's attempts.
  if (result.status === 'no-pending') return fail(409, 'NO_PENDING_ENROLLMENT')
  if (result.status === 'invalid-code') {
    const decision = recordFailures(keys, codeLimiter)
    if (!decision.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: decision.retryAfterSeconds })
    return fail(400, 'INVALID_CODE')
  }

  // TOTP is now active and the codes exist only here, so nothing below may read the
  // database again. Enrollment leaves the session epoch as it was read above.
  markMfaTokenConsumed(account.jti)
  resetFailureKeys(keys)
  const token = issueSessionToken(req.payload, account.user)
  return json({ ok: true, recoveryCodes: result.codes }, { headers: { 'Set-Cookie': sessionCookie(req, token) } })
}

export const enrollVerifyEndpoint: PayloadHandler = async (req) => {
  const body = await readJsonBody(req)
  try {
    const account = await enrollingAccount(req)
    if (!account) return fail(401, 'UNAUTHENTICATED')
    return await confirmEnrollment(req, stringField(body.code), account)
  } catch (error) {
    req.payload.logger.error({ err: rootCause(error), userId: enrollmentClaims(req)?.u }, 'MFA enrollment could not be completed')
    return fail(500, 'ENROLL_FAILED')
  }
}

export const statusEndpoint: PayloadHandler = async (req) => {
  if (!req.user) return fail(401, 'UNAUTHENTICATED')
  const user = req.user as MfaUser
  let recoveryCodesRemaining: number | null = null
  if (user.totpEnabled) {
    const fresh = await findUserById(req.payload, user.id)
    if (fresh?.recoveryCodes) {
      try {
        const parsed: unknown = JSON.parse(fresh.recoveryCodes)
        recoveryCodesRemaining = Array.isArray(parsed) ? parsed.length : null
      } catch {
        recoveryCodesRemaining = null
      }
    }
  }
  return json({ totpEnabled: Boolean(user.totpEnabled), recoveryCodesRemaining })
}

export const logoutEndpoint: PayloadHandler = async (req) => {
  return json({ ok: true }, { headers: { 'Set-Cookie': sessionCookie(req, '', true) } })
}

export const resetMfaEndpoint: PayloadHandler = async (req) => {
  if (req.user?.role !== 'admin') return fail(403, 'FORBIDDEN')
  const body = await readJsonBody(req)
  const email = stringField(body.email)
  const user = email ? await findUserByEmail(req.payload, email) : null
  if (!user) return fail(404, 'USER_NOT_FOUND')
  await resetUserMfa(req.payload, user.id)
  return json({ ok: true })
}

const RESET_FAILED = 'RESET_FAILED'
const MIN_PASSWORD_LENGTH = 12

export const passwordResetEndpoint: PayloadHandler = async (req) => {
  const body = await readJsonBody(req)
  const email = stringField(body.email)
  const code = stringField(body.code)
  const password = typeof body.password === 'string' ? body.password : ''
  const keys = limiterKeys('password-reset', email, requestIp(req))
  const limited = checkRateLimits(keys, resetPasswordLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  const reject = () => {
    const decision = recordFailures(keys, resetPasswordLimiter)
    if (!decision.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: decision.retryAfterSeconds })
    return fail(400, RESET_FAILED)
  }

  if (password.length < MIN_PASSWORD_LENGTH) return reject()
  const user = email ? await findUserByEmail(req.payload, email) : null
  // Accounts without TOTP can never self-reset; the response stays indistinguishable from a
  // wrong code so the endpoint cannot be used to enumerate accounts.
  if (!user || !user.totpEnabled) return reject()

  const ok = (await verifyUserTotp(req.payload, user, code)) || (await verifyUserRecoveryCode(req.payload, user, code))
  if (!ok) return reject()

  await setUserPassword(req.payload, user.id, password)
  resetFailureKeys(keys)
  // The epoch bump inside setUserPassword invalidates every session issued before now.
  return json({ ok: true }, { headers: { 'Set-Cookie': sessionCookie(req, '', true) } })
}

import { parseCookies, type PayloadHandler, type PayloadRequest } from 'payload'
import { toDataURL } from 'qrcode'
import { readJsonBody } from '../http/read-json-body'
import { beginTotpEnrollment, findUserByEmail, findUserById, issueSessionToken, resetUserMfa, setUserPassword, verifyTotpEnrollment, verifyUserRecoveryCode, verifyUserTotp, type MfaUser } from './users'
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

// Enrollment tokens arrive via the Authorization: MFA <token> header; the session cookie
// is also accepted so an already-enrolled user can rotate credentials from a full session.
type EnrollmentAuth = {
  userId: number | string
  enrollJti: string | null
  viaEnrollToken: boolean
}

function enrollmentClaims(req: PayloadRequest): EnrollmentAuth | null {
  const headerToken = mfaHeader(req)
  if (headerToken) {
    const claims = verifyMfaToken(headerToken, 'mfa-enroll')
    if (!claims || isMfaTokenConsumed(claims.jti)) return null
    return { userId: claims.u, enrollJti: claims.jti, viaEnrollToken: true }
  }
  const cookieToken = parseCookies(req.headers).get(`${req.payload.config.cookiePrefix}-token`)
  if (cookieToken && verifyMfaToken(cookieToken, 'session') && req.user) {
    return { userId: req.user.id, enrollJti: null, viaEnrollToken: false }
  }
  return null
}

export const enrollBeginEndpoint: PayloadHandler = async (req) => {
  const auth = enrollmentClaims(req)
  if (!auth) return fail(401, 'UNAUTHENTICATED')
  if (auth.viaEnrollToken) {
    const existing = await findUserById(req.payload, auth.userId)
    if (!existing || existing.totpEnabled) return fail(401, 'UNAUTHENTICATED')
  }
  const keys = limiterKeys('enroll-begin', String(auth.userId), requestIp(req))
  const limited = checkRateLimits(keys, codeLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  const enrollment = await beginTotpEnrollment(req.payload, auth.userId)
  const qrDataUrl = await toDataURL(enrollment.otpauthUri, { margin: 1, width: 220 })
  return json({ secret: enrollment.secret, otpauthUri: enrollment.otpauthUri, qrDataUrl })
}

export const enrollVerifyEndpoint: PayloadHandler = async (req) => {
  const body = await readJsonBody(req)
  const auth = enrollmentClaims(req)
  if (!auth) return fail(401, 'UNAUTHENTICATED')
  if (auth.viaEnrollToken) {
    const existing = await findUserById(req.payload, auth.userId)
    if (!existing || existing.totpEnabled) return fail(401, 'UNAUTHENTICATED')
  }
  const keys = limiterKeys('enroll-verify', String(auth.userId), requestIp(req))
  const limited = checkRateLimits(keys, codeLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  try {
    const { codes } = await verifyTotpEnrollment(req.payload, auth.userId, stringField(body.code))
    if (auth.enrollJti) markMfaTokenConsumed(auth.enrollJti)
    resetFailureKeys(keys)
    const user = await findUserById(req.payload, auth.userId)
    const token = user ? issueSessionToken(req.payload, user) : null
    return json(
      { ok: true, recoveryCodes: codes },
      token ? { headers: { 'Set-Cookie': sessionCookie(req, token) } } : undefined,
    )
  } catch {
    const decision = recordFailures(keys, codeLimiter)
    if (!decision.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: decision.retryAfterSeconds })
    return fail(400, 'INVALID_CODE')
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

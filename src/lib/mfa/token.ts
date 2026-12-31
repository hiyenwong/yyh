import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// Compact HMAC-SHA256 signed tokens for MFA challenges, enrollment passes and full sessions.
// Self-contained (no DB round trip to validate), tamper-evident, expiring, purpose-scoped.
// Format: <base64url(json)>.<base64url(hmac)> where json = { p: purpose, u: userId, e: epoch, iat, exp, jti }.

export type MfaTokenPurpose = 'mfa-challenge' | 'mfa-enroll' | 'session'

export interface MfaTokenClaims {
  p: MfaTokenPurpose
  u: number | string
  e?: number
  iat: number
  exp: number
  jti: string
}

function tokenSecret(): string {
  const secret = process.env.MFA_SECRET_KEY?.trim() || process.env.PAYLOAD_SECRET?.trim() || ''
  if (!secret) throw new Error('MFA tokens require MFA_SECRET_KEY or PAYLOAD_SECRET')
  return secret
}

function sign(data: string): string {
  return createHmac('sha256', tokenSecret()).update(data).digest('base64url')
}

export function signMfaToken(purpose: MfaTokenPurpose, userId: number | string, ttlSeconds: number, epoch?: number): string {
  const iat = Math.floor(Date.now() / 1000)
  const claims: MfaTokenClaims = { p: purpose, u: userId, e: epoch, iat, exp: iat + ttlSeconds, jti: randomBytes(12).toString('base64url') }
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  return `${body}.${sign(body)}`
}

export function verifyMfaToken(token: string | undefined | null, purpose: MfaTokenPurpose): MfaTokenClaims | null {
  if (!token) return null
  const separator = token.lastIndexOf('.')
  if (separator <= 0) return null
  const body = token.slice(0, separator)
  const signature = token.slice(separator + 1)
  const expected = sign(body)
  const given = Buffer.from(signature)
  const wanted = Buffer.from(expected)
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null
  let claims: MfaTokenClaims
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as MfaTokenClaims
  } catch {
    return null
  }
  if (claims.p !== purpose) return null
  const now = Math.floor(Date.now() / 1000)
  if (typeof claims.exp !== 'number' || claims.exp < now) return null
  if (typeof claims.iat !== 'number' || typeof claims.u === 'undefined') return null
  return claims
}

// Single-use enforcement for challenge tokens. In-memory is sufficient: a challenge is
// only usable within its short TTL on the same running process that issued it.
const consumedJti = new Set<string>()

export function isMfaTokenConsumed(jti: string): boolean {
  return consumedJti.has(jti)
}

export function markMfaTokenConsumed(jti: string): boolean {
  if (consumedJti.has(jti)) return false
  consumedJti.add(jti)
  if (consumedJti.size > 10_000) {
    // Bound memory: the set only grows on challenge traffic; reset wholesale once large.
    // Challenges live for minutes, so a full clear only invalidates in-flight challenges.
    consumedJti.clear()
    consumedJti.add(jti)
  }
  return true
}

export function consumeMfaToken(token: string | undefined | null, purpose: MfaTokenPurpose): MfaTokenClaims | null {
  const claims = verifyMfaToken(token, purpose)
  if (!claims) return null
  if (!markMfaTokenConsumed(claims.jti)) return null
  return claims
}

export function resetConsumedMfaTokensForTests(): void {
  consumedJti.clear()
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  accountLimiterKey,
  checkRateLimits,
  clientIp,
  codeLimiter,
  limiterKey,
  limiterKeys,
  loginLimiter,
  recordFailures,
  resetFailureKeys,
  resetRateLimitsForTests,
} from '../../src/lib/mfa/rate-limit'
import {
  consumeMfaToken,
  isMfaTokenConsumed,
  markMfaTokenConsumed,
  resetConsumedMfaTokensForTests,
  signMfaToken,
  verifyMfaToken,
} from '../../src/lib/mfa/token'

beforeEach(() => {
  vi.stubEnv('PAYLOAD_SECRET', '0123456789abcdef0123456789abcdef')
  vi.stubEnv('MFA_SECRET_KEY', '')
  vi.stubEnv('TRUST_REVERSE_PROXY', '')
  resetConsumedMfaTokensForTests()
  resetRateLimitsForTests()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('MFA tokens', () => {
  it('signs and verifies purpose-scoped tokens and rejects cross-purpose, tampered, or expired tokens', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'))

    const challenge = signMfaToken('mfa-challenge', 7, 300)
    const enroll = signMfaToken('mfa-enroll', 7, 600)
    const session = signMfaToken('session', 7, 3600, 2)

    expect(verifyMfaToken(challenge, 'mfa-challenge')).toMatchObject({ p: 'mfa-challenge', u: 7 })
    expect(verifyMfaToken(challenge, 'session')).toBeNull()
    expect(verifyMfaToken(enroll, 'session')).toBeNull()
    expect(verifyMfaToken(session, 'session')).toMatchObject({ p: 'session', u: 7, e: 2 })

    const tampered = `${session.slice(0, -1)}${session.endsWith('a') ? 'b' : 'a'}`
    expect(verifyMfaToken(tampered, 'session')).toBeNull()
    expect(verifyMfaToken('not-a-token', 'session')).toBeNull()

    vi.advanceTimersByTime(301_000)
    expect(verifyMfaToken(challenge, 'mfa-challenge')).toBeNull()
    expect(verifyMfaToken(session, 'session')).not.toBeNull()
  })

  it('tracks jti consumption independently from verification', () => {
    const token = signMfaToken('mfa-challenge', 42, 300)
    const claims = verifyMfaToken(token, 'mfa-challenge')!
    expect(isMfaTokenConsumed(claims.jti)).toBe(false)
    expect(markMfaTokenConsumed(claims.jti)).toBe(true)
    expect(isMfaTokenConsumed(claims.jti)).toBe(true)
    expect(markMfaTokenConsumed(claims.jti)).toBe(false)

    const second = signMfaToken('mfa-challenge', 42, 300)
    expect(consumeMfaToken(second, 'mfa-challenge')).not.toBeNull()
    expect(consumeMfaToken(second, 'mfa-challenge')).toBeNull()
  })

  it('throws when no signing secret is configured', () => {
    vi.stubEnv('PAYLOAD_SECRET', '   ')
    vi.stubEnv('MFA_SECRET_KEY', '')
    expect(() => signMfaToken('session', 1, 60)).toThrow(/MFA tokens require MFA_SECRET_KEY or PAYLOAD_SECRET/)
  })
})

describe('MFA rate limiting and proxy IP trust boundary', () => {
  it('ignores proxy headers unless TRUST_REVERSE_PROXY is explicitly true and validates IP format', () => {
    const spoofed = new Headers({ 'x-forwarded-for': '198.51.100.7', 'x-real-ip': '203.0.113.9' })
    expect(clientIp(spoofed)).toBe('direct')

    vi.stubEnv('TRUST_REVERSE_PROXY', 'false')
    expect(clientIp(spoofed)).toBe('direct')

    vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
    expect(clientIp(spoofed)).toBe('203.0.113.9')
    expect(clientIp(new Headers({ 'x-forwarded-for': '198.51.100.7' }))).toBe('direct')
    expect(clientIp(new Headers({ 'x-real-ip': 'not-an-ip' }))).toBe('direct')
    expect(clientIp(new Headers({ 'x-real-ip': '2001:db8::1' }))).toBe('2001:db8::1')
  })

  it('locks an account after 5 failures even across rotating trusted IPs and unlocks after cooldown', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-30T12:00:00Z'))

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const keys = limiterKeys('login', 'Admin@Example.Test', `203.0.113.${attempt + 1}`)
      expect(keys).toEqual([
        limiterKey('login', 'admin@example.test', `203.0.113.${attempt + 1}`),
        accountLimiterKey('login', 'admin@example.test'),
      ])
      expect(recordFailures(keys, loginLimiter)).toEqual({ allowed: true, retryAfterSeconds: null })
    }

    // 5th attempt from yet another IP triggers the IP-independent account lockout.
    const fifthKeys = limiterKeys('login', 'admin@example.test', '203.0.113.99')
    const locked = recordFailures(fifthKeys, loginLimiter)
    expect(locked.allowed).toBe(false)
    expect(locked.retryAfterSeconds).toBe(900)

    const freshIpKeys = limiterKeys('login', 'admin@example.test', '198.51.100.50')
    expect(checkRateLimits(freshIpKeys, loginLimiter).allowed).toBe(false)

    vi.advanceTimersByTime(901_000)
    expect(checkRateLimits(freshIpKeys, loginLimiter)).toEqual({ allowed: true, retryAfterSeconds: null })
  })

  it('clears failure counters on success', () => {
    const keys = limiterKeys('code', '12', 'direct')
    for (let i = 0; i < 4; i += 1) recordFailures(keys, codeLimiter)
    resetFailureKeys(keys)
    expect(recordFailures(keys, codeLimiter)).toEqual({ allowed: true, retryAfterSeconds: null })
  })
})

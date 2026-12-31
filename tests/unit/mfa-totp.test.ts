import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, buildOtpauthUri, generateTotpSecret, isStepAllowed, timeStepFor, totp, verifyTotpWindow } from '../../src/lib/mfa/totp'

// RFC 6238 Appendix B SHA-1 test secret: ASCII "12345678901234567890"
const RFC_SECRET_BASE32 = base32Encode(Buffer.from('12345678901234567890', 'ascii'))

describe('TOTP (RFC 4648 / 4226 / 6238)', () => {
  it('round-trips base32 encoding and rejects invalid characters', () => {
    const raw = Buffer.from('12345678901234567890', 'ascii')
    expect(RFC_SECRET_BASE32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    expect(base32Decode(`  ${RFC_SECRET_BASE32.toLowerCase()}====  `)).toEqual(raw)
    expect(() => base32Decode('INVALID!0189')).toThrow(/Invalid base32 character/)
  })

  it('matches RFC 6238 Appendix B SHA-1 test vectors', () => {
    expect(totp(RFC_SECRET_BASE32, 59_000, 30, 8)).toBe('94287082')
    expect(totp(RFC_SECRET_BASE32, 1_111_111_109_000, 30, 8)).toBe('07081804')
    expect(totp(RFC_SECRET_BASE32, 1_111_111_111_000, 30, 8)).toBe('14050471')
    expect(totp(RFC_SECRET_BASE32, 1_234_567_890_000, 30, 8)).toBe('89005924')
    expect(totp(RFC_SECRET_BASE32, 2_000_000_000_000, 30, 8)).toBe('69279037')
    expect(totp(RFC_SECRET_BASE32, 59_000, 30, 6)).toBe('287082')
  })

  it('generates 160-bit base32 secrets and builds properly encoded otpauth URIs', () => {
    const secret = generateTotpSecret()
    expect(secret).toMatch(/^[A-Z2-7]{32}$/)
    expect(base32Decode(secret)).toHaveLength(20)
    const uri = buildOtpauthUri({ accountName: 'admin+1@example.test', issuer: 'YYH Archive', secret })
    expect(uri).toBe(
      `otpauth://totp/YYH%20Archive:admin%2B1%40example.test?secret=${secret}&issuer=YYH%20Archive&algorithm=SHA1&digits=6&period=30`,
    )
  })

  it('accepts current, -1 and +1 steps and rejects ±2 steps or malformed input', () => {
    const nowMs = 1_700_000_010_000
    const currentStep = timeStepFor(nowMs)
    const prevCode = totp(RFC_SECRET_BASE32, nowMs - 30_000)
    const currCode = totp(RFC_SECRET_BASE32, nowMs)
    const nextCode = totp(RFC_SECRET_BASE32, nowMs + 30_000)
    const tooOldCode = totp(RFC_SECRET_BASE32, nowMs - 60_000)
    const tooNewCode = totp(RFC_SECRET_BASE32, nowMs + 60_000)

    expect(verifyTotpWindow(RFC_SECRET_BASE32, prevCode, nowMs)).toEqual({ ok: true, step: currentStep - 1 })
    expect(verifyTotpWindow(RFC_SECRET_BASE32, ` ${currCode.slice(0, 3)} ${currCode.slice(3)} `, nowMs)).toEqual({ ok: true, step: currentStep })
    expect(verifyTotpWindow(RFC_SECRET_BASE32, nextCode, nowMs)).toEqual({ ok: true, step: currentStep + 1 })
    expect(verifyTotpWindow(RFC_SECRET_BASE32, tooOldCode, nowMs)).toEqual({ ok: false, step: null })
    expect(verifyTotpWindow(RFC_SECRET_BASE32, tooNewCode, nowMs)).toEqual({ ok: false, step: null })
    expect(verifyTotpWindow(RFC_SECRET_BASE32, '12345', nowMs)).toEqual({ ok: false, step: null })
    expect(verifyTotpWindow(RFC_SECRET_BASE32, 'abcdef', nowMs)).toEqual({ ok: false, step: null })
  })

  it('enforces strictly monotonic anti-replay steps', () => {
    expect(isStepAllowed(100, null)).toBe(true)
    expect(isStepAllowed(100, undefined)).toBe(true)
    expect(isStepAllowed(101, 100)).toBe(true)
    expect(isStepAllowed(100, 100)).toBe(false)
    expect(isStepAllowed(99, 100)).toBe(false)
  })
})

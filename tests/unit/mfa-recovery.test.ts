import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { consumeRecoveryCode, generateRecoveryCodes, hashRecoveryCode, normalizeRecoveryCode, RECOVERY_CODE_COUNT, verifyRecoveryCode } from '../../src/lib/mfa/recovery'

beforeEach(() => {
  vi.stubEnv('PAYLOAD_SECRET', '0123456789abcdef0123456789abcdef')
  vi.stubEnv('MFA_SECRET_KEY', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('MFA recovery codes', () => {
  it('generates 10 unambiguous XXXXX-XXXXX codes without 0/O/1/I', () => {
    const codes = generateRecoveryCodes()
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT)
    for (const code of codes) {
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/)
      expect(code).not.toMatch(/[0O1I]/)
    }
  })

  it('uses a unique 128-bit random salt per hash and verifies case/hyphen insensitively', () => {
    const code = 'ABCDE-FGHJK'
    const first = hashRecoveryCode(code)
    const second = hashRecoveryCode(code)
    expect(first).not.toBe(second)

    const [salt, digest] = first.split(':')
    expect(salt).toMatch(/^[0-9a-f]{32}$/)
    expect(digest).toMatch(/^[0-9a-f]{64}$/)

    expect(verifyRecoveryCode(code, first)).toBe(true)
    expect(verifyRecoveryCode('abcde fghjk', first)).toBe(true)
    expect(verifyRecoveryCode(normalizeRecoveryCode(code), second)).toBe(true)
    expect(verifyRecoveryCode('WRONG-CODES', first)).toBe(false)
  })

  it('rejects malformed stored hashes safely under constant-time comparison', () => {
    const valid = hashRecoveryCode('ABCDE-FGHJK')
    const [salt] = valid.split(':')
    expect(verifyRecoveryCode('ABCDE-FGHJK', '')).toBe(false)
    expect(verifyRecoveryCode('ABCDE-FGHJK', 'no-colon')).toBe(false)
    expect(verifyRecoveryCode('ABCDE-FGHJK', `${salt}:short`)).toBe(false)
    expect(verifyRecoveryCode('ABCDE-FGHJK', `${salt}:${'z'.repeat(64)}`)).toBe(false)
    expect(verifyRecoveryCode('ABCDE-FGHJK', `${salt}:${'a'.repeat(64)}:extra`)).toBe(false)
    expect(verifyRecoveryCode('---', valid)).toBe(false)
  })

  it('throws when both MFA_SECRET_KEY and PAYLOAD_SECRET are missing or blank (no hardcoded fallback)', () => {
    vi.stubEnv('MFA_SECRET_KEY', '')
    vi.stubEnv('PAYLOAD_SECRET', '')
    expect(() => hashRecoveryCode('ABCDE-FGHJK')).toThrow(/MFA recovery codes require MFA_SECRET_KEY or PAYLOAD_SECRET/)

    vi.stubEnv('MFA_SECRET_KEY', '   ')
    vi.stubEnv('PAYLOAD_SECRET', '   ')
    expect(() => verifyRecoveryCode('ABCDE-FGHJK', `${'a'.repeat(32)}:${'b'.repeat(64)}`)).toThrow(
      /MFA recovery codes require MFA_SECRET_KEY or PAYLOAD_SECRET/,
    )
  })

  it('consumes a matching recovery code exactly once', () => {
    const codes = generateRecoveryCodes(4)
    const hashes = codes.map(hashRecoveryCode)
    const remaining = consumeRecoveryCode(hashes, codes[2].toLowerCase())
    expect(remaining).not.toBeNull()
    expect(remaining).toHaveLength(3)
    expect(consumeRecoveryCode(remaining!, codes[2])).toBeNull()
    expect(consumeRecoveryCode(remaining!, codes[0])).toHaveLength(2)
  })
})

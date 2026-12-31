import { pbkdf2Sync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from '../../src/lib/mfa/password'

describe('MFA password hashing', () => {
  it('hashes and verifies 600k and 100k PBKDF2-SHA256 formats', () => {
    const current = hashPassword('correct-horse-battery-staple')
    expect(current.hash.startsWith('pbkdf2-sha256-v1:')).toBe(true)
    expect(current.salt).toMatch(/^[0-9a-f]{64}$/)
    expect(verifyPassword('correct-horse-battery-staple', current.hash, current.salt)).toBe(true)
    expect(verifyPassword('wrong-password', current.hash, current.salt)).toBe(false)

    const medium = hashPassword('another-strong-password', 100000)
    expect(medium.hash.startsWith('pbkdf2-sha256-100k-v1:')).toBe(true)
    expect(verifyPassword('another-strong-password', medium.hash, medium.salt)).toBe(true)
    expect(verifyPassword('mismatch', medium.hash, medium.salt)).toBe(false)
  })

  it('verifies legacy 25k 512-byte PBKDF2 hashes and rejects invalid inputs', () => {
    const salt = '0123456789abcdef0123456789abcdef'
    const legacyHash = pbkdf2Sync('legacy-pass', salt, 25000, 512, 'sha256').toString('hex')
    expect(verifyPassword('legacy-pass', legacyHash, salt)).toBe(true)
    expect(verifyPassword('wrong', legacyHash, salt)).toBe(false)
    expect(verifyPassword('any', null, salt)).toBe(false)
    expect(verifyPassword('any', legacyHash, null)).toBe(false)
    expect(verifyPassword('any', 'pbkdf2-sha256-v1:not-hex', salt)).toBe(false)
    expect(() => hashPassword('pw', 12345)).toThrow(/Unsupported password hash iterations/)
  })
})

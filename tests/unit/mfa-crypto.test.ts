import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptSecret, encryptSecret } from '../../src/lib/mfa/crypto'

beforeEach(() => {
  vi.stubEnv('PAYLOAD_SECRET', '0123456789abcdef0123456789abcdef')
  vi.stubEnv('MFA_SECRET_KEY', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('MFA AES-256-GCM crypto', () => {
  it('encrypts to a 4-segment v1 format with unique random IVs and round-trips', () => {
    const first = encryptSecret('JBSWY3DPEHPK3PXP')
    const second = encryptSecret('JBSWY3DPEHPK3PXP')
    expect(first).not.toBe(second)
    expect(first.split('.')).toHaveLength(4)
    expect(first.startsWith('v1.')).toBe(true)
    expect(first).not.toContain('JBSWY3DPEHPK3PXP')
    expect(decryptSecret(first)).toBe('JBSWY3DPEHPK3PXP')
    expect(decryptSecret(second)).toBe('JBSWY3DPEHPK3PXP')
  })

  it('rejects tampered version, IV, auth tag, or ciphertext', () => {
    const encrypted = encryptSecret('smtp-secret-value')
    const [version, iv, tag, ciphertext] = encrypted.split('.')
    const flip = (segment: string) => `${segment[0] === 'A' ? 'B' : 'A'}${segment.slice(1)}`

    expect(() => decryptSecret(`v2.${iv}.${tag}.${ciphertext}`)).toThrow()
    expect(() => decryptSecret(`${version}.${flip(iv)}.${tag}.${ciphertext}`)).toThrow()
    expect(() => decryptSecret(`${version}.${iv}.${flip(tag)}.${ciphertext}`)).toThrow()
    expect(() => decryptSecret(`${version}.${iv}.${tag}.${flip(ciphertext)}`)).toThrow()
    expect(() => decryptSecret('malformed')).toThrow()
  })

  it('prefers MFA_SECRET_KEY over PAYLOAD_SECRET and throws when both are missing', () => {
    const withPayloadSecret = encryptSecret('secret-a')
    vi.stubEnv('MFA_SECRET_KEY', 'dedicated-mfa-key-0123456789abcdef')
    const withMfaKey = encryptSecret('secret-a')
    expect(decryptSecret(withMfaKey)).toBe('secret-a')
    expect(() => decryptSecret(withPayloadSecret)).toThrow()

    vi.stubEnv('MFA_SECRET_KEY', '   ')
    vi.stubEnv('PAYLOAD_SECRET', '   ')
    expect(() => encryptSecret('secret-a')).toThrow(/MFA encryption requires MFA_SECRET_KEY or PAYLOAD_SECRET/)
  })
})

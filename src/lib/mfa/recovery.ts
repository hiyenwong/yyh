import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

// One-time recovery codes: shown to the user exactly once at enrollment, stored only as
// 128-bit salted SHA-256 hashes with a server-side pepper, each consumable a single time.

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i
export const RECOVERY_CODE_COUNT = 10

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes: string[] = []
  for (let index = 0; index < count; index += 1) {
    let code = ''
    for (let position = 0; position < 10; position += 1) {
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
      if (position === 4) code += '-'
    }
    codes.push(code)
  }
  return codes
}

// Pepper comes from the same env-derived secret family as the MFA tokens so hashes are
// worthless without server-side configuration, on top of the per-code 128-bit random salt.
function recoveryPepper(): string {
  const secret = process.env.MFA_SECRET_KEY?.trim() || process.env.PAYLOAD_SECRET?.trim() || ''
  if (!secret) throw new Error('MFA recovery codes require MFA_SECRET_KEY or PAYLOAD_SECRET')
  return secret
}

export function hashRecoveryCode(code: string): string {
  const normalized = normalizeRecoveryCode(code)
  const salt = randomBytes(16).toString('hex')
  const digest = createHash('sha256').update(`${salt}:${recoveryPepper()}:${normalized}`).digest('hex')
  return `${salt}:${digest}`
}

export function verifyRecoveryCode(code: string, storedHash: string): boolean {
  const parts = storedHash.split(':')
  if (parts.length !== 2) return false
  const [salt, digest] = parts
  const normalized = normalizeRecoveryCode(code)
  if (!salt || !normalized || !SHA256_HEX_PATTERN.test(digest)) return false
  const actual = createHash('sha256').update(`${salt}:${recoveryPepper()}:${normalized}`).digest()
  const expected = Buffer.from(digest, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z2-9]/g, '')
}

// Returns the surviving hashes when the code matches one of them, or null when it does not.
export function consumeRecoveryCode(storedHashes: string[], code: string): string[] | null {
  let matchedIndex = -1
  for (let index = 0; index < storedHashes.length; index += 1) {
    if (verifyRecoveryCode(code, storedHashes[index]) && matchedIndex === -1) {
      matchedIndex = index
    }
  }
  if (matchedIndex === -1) return null
  return storedHashes.filter((_, position) => position !== matchedIndex)
}

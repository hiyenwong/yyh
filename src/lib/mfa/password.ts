import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto'

// Password hashing compatible with Payload's local strategy storage format
// (payload/dist/auth/strategies/local/generatePasswordSaltHash.js), so hashes stay
// interchangeable if the local strategy is ever re-enabled.

const prefixes: Record<number, string> = { 100000: 'pbkdf2-sha256-100k-v1:', 600000: 'pbkdf2-sha256-v1:' }
const keyLength = 32
const legacyIterations = 25000
const legacyKeyLength = 512

export function hashPassword(password: string, iterations = 600000): { hash: string; salt: string } {
  const prefix = prefixes[iterations]
  if (!prefix) throw new Error(`Unsupported password hash iterations: ${iterations}`)
  const salt = randomBytes(32).toString('hex')
  const hashRaw = pbkdf2Sync(password, salt, iterations, keyLength, 'sha256')
  return { hash: `${prefix}${hashRaw.toString('hex')}`, salt }
}

export function verifyPassword(password: string, storedHash: string | null | undefined, storedSalt: string | null | undefined): boolean {
  if (!storedHash || !storedSalt) return false
  let iterations = legacyIterations
  let keyLen = legacyKeyLength
  let hexHash = storedHash
  for (const [count, prefix] of Object.entries(prefixes)) {
    if (storedHash.startsWith(prefix)) {
      iterations = Number(count)
      keyLen = keyLength
      hexHash = storedHash.slice(prefix.length)
      break
    }
  }
  let expected: Buffer
  try {
    expected = Buffer.from(hexHash, 'hex')
  } catch {
    return false
  }
  const actual = pbkdf2Sync(password, storedSalt, iterations, keyLen, 'sha256')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

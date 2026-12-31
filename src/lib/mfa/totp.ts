import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// RFC 4648 base32 (no padding), as used by otpauth:// URIs.
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buffer: Buffer): string {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of buffer) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return output
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/\s+/g, '').replace(/=+$/g, '')
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index === -1) throw new Error(`Invalid base32 character: ${char}`)
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20))
}

export interface OtpauthUriOptions {
  accountName: string
  issuer: string
  secret: string
}

export function buildOtpauthUri({ accountName, issuer, secret }: OtpauthUriOptions): string {
  const encodedIssuer = encodeURIComponent(issuer)
  return `otpauth://totp/${encodedIssuer}:${encodeURIComponent(accountName)}?secret=${secret}&issuer=${encodedIssuer}&algorithm=SHA1&digits=6&period=30`
}

// RFC 4226 HOTP counter value for a decoded secret.
export function hotp(secretBytes: Buffer, counter: number, digits = 6): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', secretBytes).update(message).digest()
  const offset = digest[digest.length - 1] & 0xf
  const code = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3]
  return String(code % 10 ** digits).padStart(digits, '0')
}

export function timeStepFor(timestampMs: number, periodSeconds = 30): number {
  return Math.floor(timestampMs / 1000 / periodSeconds)
}

// RFC 6238 TOTP. Returns the digits only; tests compare against the RFC's SHA-1 vectors.
export function totp(secretBase32: string, timestampMs = Date.now(), periodSeconds = 30, digits = 6): string {
  return hotp(base32Decode(secretBase32), timeStepFor(timestampMs, periodSeconds), digits)
}

export interface TotpWindowVerification {
  ok: boolean
  step: number | null
}

// Verifies a user-submitted code against the current time step ±1 step of drift.
// Returns the matched absolute time step so callers can enforce monotonic anti-replay.
export function verifyTotpWindow(secretBase32: string, code: string, timestampMs = Date.now(), periodSeconds = 30): TotpWindowVerification {
  const normalized = code.replace(/\s+/g, '')
  if (!/^\d{6}$/.test(normalized)) return { ok: false, step: null }
  const secretBytes = base32Decode(secretBase32)
  const current = timeStepFor(timestampMs, periodSeconds)
  for (let step = current - 1; step <= current + 1; step += 1) {
    if (step < 0) continue
    const expected = hotp(secretBytes, step)
    if (timingSafeEqual(Buffer.from(expected.padStart(6, '0')), Buffer.from(normalized.padStart(6, '0')))) {
      return { ok: true, step }
    }
  }
  return { ok: false, step: null }
}

// Monotonic anti-replay: a code is only accepted when its time step is strictly
// newer than the highest step consumed before (or any step when nothing was consumed yet).
export function isStepAllowed(step: number, lastConsumedStep: number | null | undefined): boolean {
  if (lastConsumedStep == null) return true
  return step > lastConsumedStep
}

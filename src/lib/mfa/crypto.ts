import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'

// AES-256-GCM with a key derived from an environment secret. Format: v1.<iv>.<authTag>.<ciphertext>
// All base64url. Any tampering with any segment fails the GCM auth tag check on decrypt.

let cachedKey: Buffer | null = null
let cachedSource: string | null = null

function loadKey(): Buffer {
  // MFA_SECRET_KEY is the dedicated escape hatch; PAYLOAD_SECRET (≥32 chars, enforced by the
  // config) is the default source so every existing environment works without new variables.
  const source = process.env.MFA_SECRET_KEY?.trim() || process.env.PAYLOAD_SECRET?.trim() || ''
  if (cachedKey && cachedSource === source) return cachedKey
  if (!source) throw new Error('MFA encryption requires MFA_SECRET_KEY or PAYLOAD_SECRET')
  cachedKey = scryptSync(source, 'yyh-mfa-aes256gcm-v1', 32)
  cachedSource = source
  return cachedKey
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', loadKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  const encode = (value: Buffer) => value.toString('base64url')
  return `v1.${encode(iv)}.${encode(tag)}.${encode(ciphertext)}`
}

export function decryptSecret(payload: string): string {
  const [version, iv, tag, ciphertext] = payload.split('.')
  if (version !== 'v1' || !iv || !tag || !ciphertext) throw new Error('Unrecognized encrypted secret format')
  const decipher = createDecipheriv('aes-256-gcm', loadKey(), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8')
}

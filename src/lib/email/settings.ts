import type { Payload } from 'payload'
import { EMAIL_SETTINGS_GLOBAL_SLUG } from '../http/admin-routes'
import { decryptSecret, encryptSecret } from '../mfa/crypto'

// SMTP relay configuration for future notification emails only. Never used for password
// recovery — password reset is TOTP/recovery-code based by design (HIY-9).

export type EmailProvider = 'resend' | 'custom'
export type EmailSecurity = 'tls' | 'starttls' | 'none'

export interface EmailSettingsInput {
  enabled: boolean
  provider: EmailProvider
  host: string
  port: number
  security: EmailSecurity
  username: string
  password: string | null
  fromAddress: string
  fromName: string
}

export interface EmailSettingsView {
  enabled: boolean
  provider: EmailProvider
  host: string
  port: number
  security: EmailSecurity
  username: string
  fromAddress: string
  fromName: string
  passwordConfigured: boolean
}

export const RESEND_PRESET = {
  host: 'smtp.resend.com',
  port: 465,
  security: 'tls' as EmailSecurity,
  username: 'resend',
}

export function defaultFromAddress(): string {
  try {
    const hostname = new URL(process.env.SITE_URL ?? 'http://localhost:3000').hostname || 'localhost'
    return `noreply@${hostname}`
  } catch {
    return 'noreply@localhost'
  }
}

export type SettingsValidation =
  | { ok: true; value: EmailSettingsInput & { encryptedPassword: string | null } }
  | { ok: false; code: string }

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isValidEmailAddress(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim())
}

export function validateEmailSettings(raw: Record<string, unknown>, existingEncryptedPassword: string | null, existingPasswordConfigured: boolean): SettingsValidation {
  const enabled = raw.enabled === true
  const provider = raw.provider === 'custom' ? 'custom' : 'resend'
  let host = typeof raw.host === 'string' ? raw.host.trim() : ''
  let port = typeof raw.port === 'number' && Number.isInteger(raw.port) ? raw.port : 0
  let security: EmailSecurity = raw.security === 'starttls' || raw.security === 'none' ? raw.security : 'tls'
  let username = typeof raw.username === 'string' ? raw.username.trim() : ''
  const password = typeof raw.password === 'string' && raw.password.length > 0 ? raw.password : null
  let fromAddress = typeof raw.fromAddress === 'string' ? raw.fromAddress.trim().toLowerCase() : ''
  const fromName = typeof raw.fromName === 'string' ? raw.fromName.trim() : ''

  // Provider preset normalization: Resend fills any blank connection field with its known values.
  if (provider === 'resend') {
    host = host || RESEND_PRESET.host
    port = port || RESEND_PRESET.port
    security = security === 'none' ? 'none' : RESEND_PRESET.security
    username = username || RESEND_PRESET.username
  }

  if (enabled) {
    if (!host) return { ok: false, code: 'HOST_REQUIRED' }
    if (port < 1 || port > 65535) return { ok: false, code: 'PORT_INVALID' }
    if (!fromAddress) fromAddress = defaultFromAddress()
    if (!EMAIL_PATTERN.test(fromAddress)) return { ok: false, code: 'FROM_ADDRESS_INVALID' }
    if (password == null && !existingPasswordConfigured && !existingEncryptedPassword) {
      return { ok: false, code: 'PASSWORD_REQUIRED' }
    }
  } else if (fromAddress && !EMAIL_PATTERN.test(fromAddress)) {
    return { ok: false, code: 'FROM_ADDRESS_INVALID' }
  }

  return {
    ok: true,
    value: {
      enabled,
      provider,
      host,
      port,
      security,
      username,
      password,
      fromAddress: fromAddress || defaultFromAddress(),
      fromName,
      encryptedPassword: password == null ? existingEncryptedPassword : encryptSecret(password),
    },
  }
}

export interface EmailSettingsDoc {
  enabled?: boolean | null
  provider?: string | null
  host?: string | null
  port?: number | null
  security?: string | null
  username?: string | null
  fromAddress?: string | null
  fromName?: string | null
  passwordEncrypted?: string | null
  passwordConfigured?: boolean | null
}

export async function readEmailSettings(payload: Payload): Promise<EmailSettingsDoc> {
  try {
    return (await payload.findGlobal({ slug: EMAIL_SETTINGS_GLOBAL_SLUG, overrideAccess: true, depth: 0, showHiddenFields: true })) as EmailSettingsDoc
  } catch {
    return {}
  }
}

// Decrypts the stored credential for outbound SMTP use. Returns null when unconfigured.
export async function smtpPassword(payload: Payload): Promise<string | null> {
  const doc = await readEmailSettings(payload)
  if (!doc.passwordEncrypted || !doc.passwordConfigured) return null
  try {
    return decryptSecret(doc.passwordEncrypted)
  } catch {
    return null
  }
}

export function toView(doc: EmailSettingsDoc): EmailSettingsView {
  return {
    enabled: doc.enabled === true,
    provider: doc.provider === 'custom' ? 'custom' : 'resend',
    host: doc.host ?? '',
    port: typeof doc.port === 'number' ? doc.port : 0,
    security: doc.security === 'starttls' || doc.security === 'none' ? doc.security : 'tls',
    username: doc.username ?? '',
    fromAddress: doc.fromAddress ?? defaultFromAddress(),
    fromName: doc.fromName ?? '',
    passwordConfigured: doc.passwordConfigured === true,
  }
}

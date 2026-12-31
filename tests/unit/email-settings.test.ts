import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultFromAddress, isValidEmailAddress, RESEND_PRESET, toView, validateEmailSettings } from '../../src/lib/email/settings'
import { decryptSecret, encryptSecret } from '../../src/lib/mfa/crypto'

beforeEach(() => {
  vi.stubEnv('PAYLOAD_SECRET', '0123456789abcdef0123456789abcdef')
  vi.stubEnv('SITE_URL', 'https://archive.example.test/yyh')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('email settings validation and helpers', () => {
  it('derives defaultFromAddress from SITE_URL hostname and validates email format', () => {
    expect(defaultFromAddress()).toBe('noreply@archive.example.test')
    expect(isValidEmailAddress('admin@example.test')).toBe(true)
    expect(isValidEmailAddress('invalid-email')).toBe(false)
    expect(isValidEmailAddress('a@b')).toBe(false)
  })

  it('auto-fills Resend preset fields and encrypts supplied API keys', () => {
    const result = validateEmailSettings({ enabled: true, provider: 'resend', password: 're_live_secret_key' }, null, false)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toMatchObject({
      enabled: true,
      provider: 'resend',
      host: RESEND_PRESET.host,
      port: RESEND_PRESET.port,
      security: RESEND_PRESET.security,
      username: RESEND_PRESET.username,
      fromAddress: 'noreply@archive.example.test',
    })
    expect(result.value.encryptedPassword?.startsWith('v1.')).toBe(true)
    expect(decryptSecret(result.value.encryptedPassword!)).toBe('re_live_secret_key')
  })

  it('preserves existing encrypted password when password is omitted on save', () => {
    const existing = encryptSecret('existing-key')
    const result = validateEmailSettings(
      { enabled: true, provider: 'custom', host: 'smtp.internal.test', port: 587, security: 'starttls', username: 'mailer', password: '' },
      existing,
      true,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.encryptedPassword).toBe(existing)
  })

  it('rejects missing host, invalid port, invalid from address, and missing initial password when enabled', () => {
    expect(validateEmailSettings({ enabled: true, provider: 'custom', port: 587, password: 'pw' }, null, false)).toEqual({
      ok: false,
      code: 'HOST_REQUIRED',
    })
    expect(validateEmailSettings({ enabled: true, provider: 'custom', host: 'smtp.test', port: 70000, password: 'pw' }, null, false)).toEqual({
      ok: false,
      code: 'PORT_INVALID',
    })
    expect(
      validateEmailSettings({ enabled: true, provider: 'resend', fromAddress: 'bad-address', password: 'pw' }, null, false),
    ).toEqual({ ok: false, code: 'FROM_ADDRESS_INVALID' })
    expect(validateEmailSettings({ enabled: true, provider: 'resend' }, null, false)).toEqual({
      ok: false,
      code: 'PASSWORD_REQUIRED',
    })
  })

  it('never leaks passwordEncrypted in toView()', () => {
    const view = toView({
      enabled: true,
      provider: 'resend',
      host: 'smtp.resend.com',
      port: 465,
      security: 'tls',
      username: 'resend',
      fromAddress: 'noreply@archive.example.test',
      fromName: 'YYH',
      passwordEncrypted: encryptSecret('super-secret'),
      passwordConfigured: true,
    })
    expect(view.passwordConfigured).toBe(true)
    expect('passwordEncrypted' in view).toBe(false)
  })
})

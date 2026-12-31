import type { PayloadHandler, PayloadRequest } from 'payload'
import { EMAIL_SETTINGS_GLOBAL_SLUG } from '../http/admin-routes'
import { readJsonBody } from '../http/read-json-body'
import { checkRateLimits, clientIp, limiterKeys, recordFailures, resetFailureKeys, type LimiterOptions } from '../mfa/rate-limit'
import { isValidEmailAddress, readEmailSettings, smtpPassword, toView, validateEmailSettings } from './settings'
import { transporterFor } from './smtp'

function fail(status: number, code: string, extra?: Record<string, unknown>): Response {
  return Response.json({ error: code, ...extra }, { status })
}

function requireAdmin(req: PayloadRequest): Response | null {
  if (!req.user) return fail(401, 'UNAUTHENTICATED')
  if (req.user.role !== 'admin') return fail(403, 'FORBIDDEN')
  return null
}

function sanitizeSmtpError(message: string, password: string | null): string {
  let sanitized = message
  if (password) {
    sanitized = sanitized.split(password).join('[redacted]')
  }
  return sanitized.replace(/(pass|auth|secret|token)[^\s]*/gi, '[redacted]')
}

const testLimiter: LimiterOptions = { maxFailures: 5, lockSeconds: 60 }

// Saves settings. The password/API key field may be left empty to keep the existing
// credential; when present it is AES-256-GCM encrypted before touching the database and
// is never echoed back.
export const saveEmailSettingsEndpoint: PayloadHandler = async (req) => {
  const denied = requireAdmin(req)
  if (denied) return denied
  const body = await readJsonBody(req)
  const existing = await readEmailSettings(req.payload)
  const validation = validateEmailSettings(body, existing.passwordEncrypted ?? null, existing.passwordConfigured === true)
  if (!validation.ok) return fail(400, validation.code)

  await req.payload.updateGlobal({
    slug: EMAIL_SETTINGS_GLOBAL_SLUG,
    data: {
      enabled: validation.value.enabled,
      provider: validation.value.provider,
      host: validation.value.host,
      port: validation.value.port,
      security: validation.value.security,
      username: validation.value.username,
      fromAddress: validation.value.fromAddress,
      fromName: validation.value.fromName,
      passwordEncrypted: validation.value.encryptedPassword,
      passwordConfigured: validation.value.encryptedPassword != null,
    },
    overrideAccess: true,
  })
  return Response.json({ ok: true, settings: toView(await readEmailSettings(req.payload)) })
}

// Sends one clearly-labeled test message through the configured relay.
// Defaults the recipient to the signed-in admin's email (never noreply@ which has no MX
// on outbound-only sending domains), with optional explicit `{ to }` override.
// Errors are sanitized: relay host/port are fine to show, credentials never are.
export const testEmailSettingsEndpoint: PayloadHandler = async (req) => {
  const denied = requireAdmin(req)
  if (denied) return denied
  const keys = limiterKeys('email-test', String(req.user?.id ?? ''), clientIp(req.headers))
  const limited = checkRateLimits(keys, testLimiter)
  if (!limited.allowed) return fail(429, 'RATE_LIMITED', { retryAfterSeconds: limited.retryAfterSeconds })

  const doc = await readEmailSettings(req.payload)
  if (doc.enabled !== true) return fail(400, 'EMAIL_DISABLED')
  if (!doc.host || !doc.port || doc.passwordConfigured !== true || !doc.fromAddress) return fail(400, 'EMAIL_NOT_CONFIGURED')

  const body = await readJsonBody(req)
  const requestedTo = typeof body.to === 'string' ? body.to.trim().toLowerCase() : ''
  const adminEmail = typeof req.user?.email === 'string' ? req.user.email.trim().toLowerCase() : ''
  const to = requestedTo || adminEmail
  if (!to || !isValidEmailAddress(to)) return fail(400, 'TO_ADDRESS_INVALID')

  let password: string | null = null
  try {
    password = await smtpPassword(req.payload)
    if (!password) return fail(400, 'EMAIL_NOT_CONFIGURED')
    const transporter = transporterFor(doc, password)
    await transporter.sendMail({
      from: doc.fromName ? `"${doc.fromName}" <${doc.fromAddress}>` : doc.fromAddress,
      to,
      subject: '[YYH] Test email / 测试邮件',
      text: [
        'This is a test message from the YYH admin email settings (HIY-9).',
        'It verifies that the configured SMTP relay works.',
        '这是一封来自 YYH 后台邮件设置的测试邮件，用于验证 SMTP 中继配置是否可用。',
        `Sent at ${new Date().toISOString()}`,
      ].join('\n'),
    })
    resetFailureKeys(keys)
    return Response.json({ ok: true })
  } catch (error) {
    recordFailures(keys, testLimiter)
    const message = error instanceof Error ? error.message : 'Unknown SMTP error'
    return fail(502, 'SEND_FAILED', { detail: sanitizeSmtpError(message, password) })
  }
}

import nodemailer, { type Transporter } from 'nodemailer'
import type { Payload } from 'payload'
import { EMAIL_SETTINGS_GLOBAL_SLUG } from '../http/admin-routes'
import { smtpPassword, type EmailSettingsDoc } from './settings'

export interface OutboundEmail {
  to: string
  subject: string
  text: string
}

export function transporterFor(doc: EmailSettingsDoc, password: string | null): Transporter {
  return nodemailer.createTransport({
    host: doc.host ?? '',
    port: typeof doc.port === 'number' ? doc.port : 587,
    secure: doc.security === 'tls',
    requireTLS: doc.security === 'starttls',
    auth: doc.username && password ? { user: doc.username, pass: password } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  })
}

// Sends one notification email through the configured SMTP relay.
// Throws when SMTP is disabled, unconfigured, or the relay rejects the message.
export async function sendNotificationEmail(payload: Payload, message: OutboundEmail): Promise<void> {
  const doc = await readSettingsOrThrow(payload)
  const password = await smtpPassword(payload)
  const transporter = transporterFor(doc, password)
  await transporter.sendMail({
    from: doc.fromName ? `"${doc.fromName}" <${doc.fromAddress}>` : doc.fromAddress ?? '',
    to: message.to,
    subject: message.subject,
    text: message.text,
  })
}

async function readSettingsOrThrow(payload: Payload): Promise<EmailSettingsDoc> {
  const doc = (await payload.findGlobal({ slug: EMAIL_SETTINGS_GLOBAL_SLUG, overrideAccess: true, depth: 0, showHiddenFields: true }).catch(() => null)) as EmailSettingsDoc | null
  if (!doc) throw new Error('Email settings are missing')
  if (doc.enabled !== true) throw new Error('Email sending is disabled')
  if (!doc.host || !doc.port) throw new Error('Email relay is not configured')
  if (doc.passwordConfigured !== true) throw new Error('Email relay credentials are not configured')
  return doc
}

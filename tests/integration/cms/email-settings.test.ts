import { createServer, type Server } from 'node:net'
import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Payload, PayloadRequest } from 'payload'
import { EMAIL_SETTINGS_GLOBAL_SLUG } from '../../../src/lib/http/admin-routes'
import { saveEmailSettingsEndpoint, testEmailSettingsEndpoint } from '../../../src/lib/email/endpoints'
import { sendNotificationEmail } from '../../../src/lib/email/smtp'
import { resetRateLimitsForTests } from '../../../src/lib/mfa/rate-limit'
import { createUserWithPassword, type MfaUser } from '../../../src/lib/mfa/users'
import { getPayloadClient } from '../../../src/lib/payload/server'

interface RecordedMessage {
  mailFrom: string
  rcptTo: string[]
  data: string
}

class MockSmtpServer {
  private server: Server | null = null
  public port = 0
  public rejectAuth = false
  public messages: RecordedMessage[] = []

  async start(): Promise<void> {
    this.server = createServer((socket) => {
      let buffer = ''
      let inData = false
      let awaitingAuthStep: 'none' | 'user' | 'pass' = 'none'
      let current: RecordedMessage = { mailFrom: '', rcptTo: [], data: '' }

      socket.write('220 mock-smtp.local ESMTP ready\r\n')
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        while (true) {
          if (inData) {
            const endMarker = buffer.indexOf('\r\n.\r\n')
            if (endMarker === -1) break
            current.data += buffer.slice(0, endMarker)
            buffer = buffer.slice(endMarker + 5)
            inData = false
            this.messages.push(current)
            current = { mailFrom: '', rcptTo: [], data: '' }
            socket.write('250 2.0.0 OK queued\r\n')
            continue
          }

          const lineEnd = buffer.indexOf('\r\n')
          if (lineEnd === -1) break
          const line = buffer.slice(0, lineEnd)
          buffer = buffer.slice(lineEnd + 2)
          const upper = line.toUpperCase()

          if (awaitingAuthStep === 'user') {
            awaitingAuthStep = 'pass'
            socket.write('334 UGFzc3dvcmQ6\r\n')
          } else if (awaitingAuthStep === 'pass') {
            awaitingAuthStep = 'none'
            socket.write(this.rejectAuth ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Authentication successful\r\n')
          } else if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-mock-smtp.local\r\n250 AUTH PLAIN LOGIN\r\n')
          } else if (upper.startsWith('AUTH PLAIN')) {
            socket.write(this.rejectAuth ? '535 5.7.8 Authentication failed\r\n' : '235 2.7.0 Authentication successful\r\n')
          } else if (upper.startsWith('AUTH LOGIN')) {
            awaitingAuthStep = 'user'
            socket.write('334 VXNlcm5hbWU6\r\n')
          } else if (upper.startsWith('MAIL FROM:')) {
            current.mailFrom = line.slice(10).trim()
            socket.write('250 2.1.0 OK\r\n')
          } else if (upper.startsWith('RCPT TO:')) {
            current.rcptTo.push(line.slice(8).trim())
            socket.write('250 2.1.5 OK\r\n')
          } else if (upper === 'DATA') {
            inData = true
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n')
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n')
            socket.end()
          } else {
            socket.write('250 OK\r\n')
          }
        }
      })
    })

    await new Promise<void>((resolve) => {
      this.server!.listen(0, '127.0.0.1', () => {
        const address = this.server!.address()
        if (address && typeof address === 'object') this.port = address.port
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    if (!this.server) return
    await new Promise<void>((resolve) => this.server!.close(() => resolve()))
    this.server = null
  }
}

function jsonRequest(
  payload: Payload,
  options: { body?: Record<string, unknown>; user?: Record<string, unknown> | null } = {},
): PayloadRequest {
  const { body, user = null } = options
  const headers = new Headers()
  if (body !== undefined) headers.set('content-type', 'application/json')
  const webRequest = new Request('http://localhost:3000/api/globals/emailSettings/test', {
    method: 'POST',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return Object.assign(webRequest, {
    payload,
    user: user as PayloadRequest['user'],
  }) as unknown as PayloadRequest
}

describe('HIY-9 admin email settings integration', () => {
  let cms: Payload
  let admin: MfaUser
  let editor: MfaUser
  const smtp = new MockSmtpServer()
  const secretCredential = 're_super_secret_smtp_password_9876'

  const rawRows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

  beforeAll(async () => {
    await smtp.start()
    cms = await getPayloadClient()
    await cms.db.migrate()
    admin = await createUserWithPassword(cms, {
      email: 'admin-inbox@example.test',
      password: 'admin-email-password-1234',
      role: 'admin',
    })
    editor = await createUserWithPassword(cms, {
      email: 'editor-inbox@example.test',
      password: 'editor-email-password-1234',
      role: 'editor',
    })
  })

  beforeEach(() => {
    resetRateLimitsForTests()
    smtp.rejectAuth = false
    smtp.messages = []
  })

  afterAll(async () => {
    await smtp.stop()
    await cms?.destroy()
  })

  it('restricts reading, saving, and testing emailSettings strictly to admins', async () => {
    await expect(
      cms.findGlobal({ slug: EMAIL_SETTINGS_GLOBAL_SLUG, overrideAccess: false }),
    ).rejects.toThrow()
    await expect(
      cms.findGlobal({ slug: EMAIL_SETTINGS_GLOBAL_SLUG, overrideAccess: false, user: { ...editor, collection: 'users' } as never }),
    ).rejects.toThrow()

    expect((await saveEmailSettingsEndpoint(jsonRequest(cms, { user: null, body: {} }))).status).toBe(401)
    expect((await saveEmailSettingsEndpoint(jsonRequest(cms, { user: { id: editor.id, email: editor.email, role: 'editor' }, body: {} }))).status).toBe(403)
    expect((await testEmailSettingsEndpoint(jsonRequest(cms, { user: null, body: {} }))).status).toBe(401)
    expect((await testEmailSettingsEndpoint(jsonRequest(cms, { user: { id: editor.id, email: editor.email, role: 'editor' }, body: {} }))).status).toBe(403)
  })

  it('encrypts SMTP credentials at rest, never echoes secrets, and retains saved credentials when password is left blank', async () => {
    const adminActor = { id: admin.id, email: admin.email, role: 'admin' }
    const saveRes = await saveEmailSettingsEndpoint(
      jsonRequest(cms, {
        user: adminActor,
        body: {
          enabled: true,
          provider: 'custom',
          host: '127.0.0.1',
          port: smtp.port,
          security: 'none',
          username: 'mailer',
          password: secretCredential,
          fromAddress: 'noreply@archive.example.test',
          fromName: 'YYH Archive',
        },
      }),
    )
    expect(saveRes.status).toBe(200)
    const savedBody = (await saveRes.json()) as { ok: boolean; settings: Record<string, unknown> }
    expect(savedBody.ok).toBe(true)
    expect(savedBody.settings.passwordConfigured).toBe(true)
    expect(savedBody.settings.passwordEncrypted).toBeUndefined()
    expect(JSON.stringify(savedBody)).not.toContain(secretCredential)

    // Raw SQLite stores only v1. AES-256-GCM ciphertext.
    const [dbRow] = await rawRows('SELECT password_encrypted, password_configured FROM email_settings LIMIT 1')
    expect(dbRow.password_configured).toBe(1)
    expect(String(dbRow.password_encrypted).startsWith('v1.')).toBe(true)
    expect(String(dbRow.password_encrypted)).not.toContain(secretCredential)

    // Payload global GET for admin returns passwordConfigured without passwordEncrypted.
    const globalRead = (await cms.findGlobal({
      slug: EMAIL_SETTINGS_GLOBAL_SLUG,
      overrideAccess: false,
      user: { ...admin, collection: 'users' } as never,
    })) as unknown as Record<string, unknown>
    expect(globalRead.passwordConfigured).toBe(true)
    expect(globalRead.passwordEncrypted).toBeUndefined()

    // Re-saving with empty password keeps the exact existing encrypted credential.
    const keepRes = await saveEmailSettingsEndpoint(
      jsonRequest(cms, {
        user: adminActor,
        body: {
          enabled: true,
          provider: 'custom',
          host: '127.0.0.1',
          port: smtp.port,
          security: 'none',
          username: 'mailer',
          password: '',
          fromAddress: 'noreply@archive.example.test',
          fromName: 'YYH Updated',
        },
      }),
    )
    expect(keepRes.status).toBe(200)
    const [dbRowAfter] = await rawRows('SELECT password_encrypted, from_name FROM email_settings LIMIT 1')
    expect(dbRowAfter.password_encrypted).toBe(dbRow.password_encrypted)
    expect(dbRowAfter.from_name).toBe('YYH Updated')
  })

  it('defaults test email recipient to the signed-in admin email (never noreply@), honors explicit to, and sanitizes SMTP errors', async () => {
    const adminActor = { id: admin.id, email: admin.email, role: 'admin' }

    // Empty body -> defaults to req.user.email, NOT doc.fromAddress (noreply@archive.example.test).
    const defaultTest = await testEmailSettingsEndpoint(jsonRequest(cms, { user: adminActor, body: {} }))
    expect(defaultTest.status).toBe(200)
    expect(smtp.messages).toHaveLength(1)
    expect(smtp.messages[0].mailFrom).toContain('noreply@archive.example.test')
    expect(smtp.messages[0].rcptTo).toEqual(['<admin-inbox@example.test>'])
    expect(smtp.messages[0].data).toContain('To: admin-inbox@example.test')
    expect(smtp.messages[0].data).toContain('This is a test message from the YYH admin email settings (HIY-9).')

    // Explicit valid recipient override works.
    const explicitTest = await testEmailSettingsEndpoint(
      jsonRequest(cms, { user: adminActor, body: { to: 'ops-check@example.test' } }),
    )
    expect(explicitTest.status).toBe(200)
    expect(smtp.messages).toHaveLength(2)
    expect(smtp.messages[1].rcptTo).toEqual(['<ops-check@example.test>'])

    // Invalid recipient returns 400 TO_ADDRESS_INVALID.
    const invalidTo = await testEmailSettingsEndpoint(
      jsonRequest(cms, { user: adminActor, body: { to: 'not-an-email' } }),
    )
    expect(invalidTo.status).toBe(400)
    expect(await invalidTo.json()).toEqual({ error: 'TO_ADDRESS_INVALID' })

    // sendNotificationEmail delivers via the configured relay.
    await sendNotificationEmail(cms, {
      to: 'notify@example.test',
      subject: 'Notification test',
      text: 'Hello notification',
    })
    expect(smtp.messages).toHaveLength(3)
    expect(smtp.messages[2].rcptTo).toEqual(['<notify@example.test>'])

    // Simulated SMTP authentication failure returns 502 SEND_FAILED without leaking credentials.
    smtp.rejectAuth = true
    const failedTest = await testEmailSettingsEndpoint(jsonRequest(cms, { user: adminActor, body: {} }))
    expect(failedTest.status).toBe(502)
    const failedBody = (await failedTest.json()) as { error: string; detail: string }
    expect(failedBody.error).toBe('SEND_FAILED')
    expect(failedBody.detail).not.toContain(secretCredential)
  })
})

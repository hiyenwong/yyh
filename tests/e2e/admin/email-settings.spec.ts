import { createServer, type Server } from 'node:net'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { signInPageWithMfaSession } from './mfa-helpers'

interface SmtpEnvelope {
  mailFrom: string
  rcptTo: string[]
  data: string
}

class LocalMockSmtp {
  private server: Server | null = null
  public port = 0
  public rejectAuth = false
  public messages: SmtpEnvelope[] = []

  async start(): Promise<void> {
    this.server = createServer((socket) => {
      let buffer = ''
      let inData = false
      let current: SmtpEnvelope = { mailFrom: '', rcptTo: [], data: '' }
      socket.write('220 mock-e2e-smtp.local ESMTP\r\n')
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        while (true) {
          if (inData) {
            const end = buffer.indexOf('\r\n.\r\n')
            if (end === -1) break
            current.data += buffer.slice(0, end)
            buffer = buffer.slice(end + 5)
            inData = false
            this.messages.push(current)
            current = { mailFrom: '', rcptTo: [], data: '' }
            socket.write('250 2.0.0 OK\r\n')
            continue
          }
          const nl = buffer.indexOf('\r\n')
          if (nl === -1) break
          const line = buffer.slice(0, nl)
          buffer = buffer.slice(nl + 2)
          const upper = line.toUpperCase()
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-mock-e2e-smtp.local\r\n250 AUTH PLAIN\r\n')
          } else if (upper.startsWith('AUTH PLAIN')) {
            socket.write(this.rejectAuth ? '535 5.7.8 Auth rejected\r\n' : '235 2.7.0 OK\r\n')
          } else if (upper.startsWith('MAIL FROM:')) {
            current.mailFrom = line.slice(10).trim()
            socket.write('250 OK\r\n')
          } else if (upper.startsWith('RCPT TO:')) {
            current.rcptTo.push(line.slice(8).trim())
            socket.write('250 OK\r\n')
          } else if (upper === 'DATA') {
            inData = true
            socket.write('354 Go ahead\r\n')
          } else if (upper === 'QUIT') {
            socket.write('221 Bye\r\n')
            socket.end()
          } else {
            socket.write('250 OK\r\n')
          }
        }
      })
    })

    await new Promise<void>((resolve) => {
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address()
        if (addr && typeof addr === 'object') this.port = addr.port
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

test.describe('HIY-9 admin email settings (Boards 10-13)', () => {
  const smtp = new LocalMockSmtp()

  test.beforeAll(async () => { await smtp.start() })
  test.afterAll(async () => { await smtp.stop() })
  test.beforeEach(() => {
    smtp.rejectAuth = false
    smtp.messages = []
  })

  test('allows admin to configure Resend/Custom SMTP, verify DNS guidance, and send test email to admin inbox', async ({ page, baseURL }) => {
    const secretKey = 're_e2e_secret_api_key_99999'
    await signInPageWithMfaSession(page, 'admin', baseURL!)
    await page.context().addCookies([{ name: 'payload-lng', value: 'en', url: baseURL! }])
    await page.setViewportSize({ width: 1440, height: 900 })

    // Board 10: dashboard entry visible for admin.
    await page.goto('/admin')
    const manageLink = page.getByRole('link', { name: 'Manage email settings' })
    await expect(manageLink).toBeVisible()
    await manageLink.click()
    await expect(page).toHaveURL(/\/admin\/email-settings/)
    await expect(page.getByTestId('email-settings-page')).toBeVisible()

    // Purpose boundary + DNS checklist visible.
    await expect(page.getByText(/Password recovery never uses email/i)).toBeVisible()
    await expect(page.getByText(/SPF record/i)).toBeVisible()
    await expect(page.getByText(/DKIM record/i)).toBeVisible()
    await expect(page.getByText(/DMARC record/i)).toBeVisible()
    await expect(page.getByText(/MX record & dedicated IP/i)).toBeVisible()

    // Resend preset defaults.
    await expect(page.locator('#email-provider')).toHaveValue('resend')
    await expect(page.locator('#email-host')).toHaveValue('smtp.resend.com')
    await expect(page.locator('#email-port')).toHaveValue('465')

    // Board 12: Custom SMTP validation error (invalid port).
    await page.locator('#email-provider').selectOption('custom')
    await page.getByRole('checkbox').check()
    await page.locator('#email-host').fill('127.0.0.1')
    await page.locator('#email-port').fill('99999')
    await page.locator('#email-security').selectOption('none')
    await page.locator('#email-username').fill('mailer')
    await page.locator('#email-password').fill(secretKey)
    await page.locator('#email-from-address').fill('noreply@archive.example.test')
    await page.getByRole('button', { name: 'Save settings' }).click()
    await expect(page.locator('#email-port-error')).toContainText('PORT_INVALID')

    // Valid Custom SMTP save -> clears password box, keeps credential encrypted.
    await page.locator('#email-port').fill(String(smtp.port))
    await page.getByRole('button', { name: 'Save settings' }).click()
    await expect(page.locator('[data-testid="email-settings-page"] [role="status"]')).toContainText('Email settings saved.')
    await expect(page.locator('#email-password')).toHaveValue('')

    // Reload -> password remains empty, default test recipient is admin@example.test (never noreply@).
    await page.reload()
    await expect(page.locator('#email-password')).toHaveValue('')
    await expect(page.locator('#email-test-to')).toHaveValue('admin@example.test')

    // Board 11: send test email to default admin inbox via local Mock SMTP.
    await page.getByRole('button', { name: 'Send test email' }).click()
    await expect(page.locator('[data-testid="email-settings-page"] [role="status"]')).toContainText('admin@example.test')
    expect(smtp.messages).toHaveLength(1)
    expect(smtp.messages[0].rcptTo).toEqual(['<admin@example.test>'])

    // Board 12: simulated auth rejection shows sanitized 502 SEND_FAILED without secret plaintext.
    smtp.rejectAuth = true
    await page.getByRole('button', { name: 'Send test email' }).click()
    const alert = page.locator('[data-testid="email-settings-page"] [role="alert"]')
    await expect(alert).toContainText('502 SEND_FAILED')
    expect(await alert.innerText()).not.toContain(secretKey)

    // Responsive 390px/320px zero horizontal overflow + axe-core a11y check.
    const axe = await new AxeBuilder({ page }).analyze()
    const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    expect(severe).toEqual([])

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
    }
  })

  test('hides dashboard card from editor and shows 403 Forbidden with zero form fields (Board 13)', async ({ page, baseURL }) => {
    await signInPageWithMfaSession(page, 'editor', baseURL!)
    await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: baseURL! }])

    await page.goto('/admin')
    await expect(page.getByRole('link', { name: /管理邮件设置|Manage email settings/ })).toHaveCount(0)

    await page.goto('/admin/email-settings')
    await expect(page.getByTestId('email-settings-forbidden')).toBeVisible()
    await expect(page.getByTestId('email-settings-forbidden')).toContainText('403')
    await expect(page.locator('#email-host')).toHaveCount(0)
    await expect(page.locator('#email-password')).toHaveCount(0)
    await expect(page.getByRole('link', { name: '返回控制面板' })).toBeVisible()
  })
})

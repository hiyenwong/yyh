import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { previousStepTotp } from '../../setup/totp-step'
import { createMfaApiContext } from './mfa-helpers'

const PASSWORD = 'hiy137-local-test-password'
const VERIFY = '**/api/users/mfa/enroll-verify'
const BEGIN = '**/api/users/mfa/enroll-begin'

// Each test gets its own unenrolled account and drives it to /admin/mfa-setup in Chinese.
async function openSetup(page: Page, admin: APIRequestContext, baseURL: string, email: string): Promise<void> {
  const created = await admin.post('/api/users', { data: { email, newPassword: PASSWORD, role: 'editor' } })
  expect(created.ok(), await created.text()).toBeTruthy()
  await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: baseURL }])
  await page.goto('/admin/login')
  await page.locator('#mfa-email').fill(email)
  await page.locator('#mfa-password').fill(PASSWORD)
  await page.locator('button[type="submit"]').click()
  await expect(page.getByTestId('mfa-manual-secret')).toBeVisible()
}

const shownSecret = async (page: Page) => (await page.getByTestId('mfa-manual-secret').locator('span').allInnerTexts()).join('')

test.describe('HIY-137 enrollment failures are told apart', () => {
  let admin: APIRequestContext

  test.beforeEach(async ({ playwright, baseURL }) => {
    admin = await createMfaApiContext(playwright, baseURL!, 'admin')
  })

  test.afterEach(async () => {
    await admin.dispose()
  })

  test('offers a new QR code when an admin reset removes the pending key', async ({ page, baseURL }) => {
    const email = 'hiy137-stale@example.test'
    await openSetup(page, admin, baseURL!, email)
    const first = await shownSecret(page)
    const reset = await admin.post('/api/users/mfa/reset', { data: { email } })
    expect(reset.ok(), await reset.text()).toBeTruthy()

    await page.locator('#totp-confirm').fill(await previousStepTotp(first))
    await page.locator('button[type="submit"]').click()

    await expect(page.locator('main [role="alert"]')).toContainText('绑定密钥已失效')
    await expect(page.locator('main [role="alert"]')).toContainText('删除验证器 App 中刚添加的旧条目')
    const regenerate = page.getByRole('button', { name: '重新生成二维码' })
    await expect(regenerate).toBeFocused()

    // Hold the request open to see the loading state and that a second click sends nothing.
    let begins = 0
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route(BEGIN, async (route) => {
      begins += 1
      await held
      await route.continue()
    })
    await regenerate.click()
    const loading = page.getByRole('button', { name: '正在准备验证器二维码…' })
    await expect(loading).toBeDisabled()
    await loading.click({ force: true })
    release()

    await expect(page.getByTestId('mfa-manual-secret')).toBeVisible()
    expect(begins).toBe(1)
    const second = await shownSecret(page)
    expect(second).not.toBe(first)
    await expect(page.locator('#totp-confirm')).toHaveValue('')
    await page.locator('#totp-confirm').fill(await previousStepTotp(second))
    await page.locator('button[type="submit"]').click()
    await expect(page.getByTestId('recovery-codes-grid')).toBeVisible()
  })

  test('shows the expired page when the token has lapsed by the time a new code is requested', async ({ page, baseURL }) => {
    const email = 'hiy137-expired@example.test'
    await openSetup(page, admin, baseURL!, email)
    const secret = await shownSecret(page)
    expect((await admin.post('/api/users/mfa/reset', { data: { email } })).ok()).toBeTruthy()
    await page.locator('#totp-confirm').fill(await previousStepTotp(secret))
    await page.locator('button[type="submit"]').click()
    const regenerate = page.getByRole('button', { name: '重新生成二维码' })
    await expect(regenerate).toBeVisible()

    // The server rejects this token exactly as it rejects one past its ten minutes.
    await page.evaluate(() => window.sessionStorage.setItem('yyh-mfa-enroll-token', 'lapsed'))
    await regenerate.click()

    await expect(page.locator('main [role="alert"]')).toContainText('绑定会话已失效')
    await expect(page.getByRole('link', { name: '返回登录' })).toBeVisible()
  })

  test('reports server and network faults without blaming the code, and clears the banner on retry', async ({ page, baseURL }) => {
    await openSetup(page, admin, baseURL!, 'hiy137-faults@example.test')
    const secret = await shownSecret(page)
    const input = page.locator('#totp-confirm')
    const activate = page.locator('button[type="submit"]')
    const banner = page.locator('main [role="alert"]')

    await page.route(VERIFY, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"ENROLL_FAILED"}' }))
    await input.fill('123456')
    await activate.click()
    await expect(banner).toContainText('暂时无法完成绑定')
    await expect(banner).toContainText('本次不计入尝试次数')
    await expect(input).toHaveAttribute('aria-invalid', 'false')
    await expect(page.locator('#totp-confirm-error')).toHaveCount(0)
    await expect(activate).toBeEnabled()

    await page.unroute(VERIFY)
    await page.route(VERIFY, (route) => route.abort('failed'))
    await activate.click()
    await expect(banner).toContainText('未收到服务器的正常响应')
    await expect(banner).toHaveCount(1)
    await expect(input).toHaveAttribute('aria-invalid', 'false')
    await expect(activate).toBeEnabled()

    // An answer that is neither of the known codes is treated like no answer.
    await page.unroute(VERIFY)
    await page.route(VERIFY, (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }))
    await activate.click()
    await expect(banner).toContainText('未收到服务器的正常响应')

    // Retrying with a wrong code drops the banner and leaves only the inline message.
    await page.unroute(VERIFY)
    await input.fill('000000')
    await activate.click()
    await expect(page.locator('#totp-confirm-error')).toContainText('验证码无效')
    await expect(banner).toHaveCount(1)
    await expect(banner).not.toContainText('暂时无法完成绑定')

    await input.fill(await previousStepTotp(secret))
    await activate.click()
    await expect(page.getByTestId('recovery-codes-grid')).toBeVisible()
  })
})

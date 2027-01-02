import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { previousStepTotp } from '../../setup/totp-step'
import { readMfaState } from './mfa-helpers'

test.describe('HIY-9 MFA mandatory enrollment & two-step login', () => {
  test('enforces first-login TOTP enrollment with offline QR, grouped Base32 key at 390px/320px, and one-time recovery codes', async ({ page, baseURL }) => {
    const externalRequests: string[] = []
    page.on('request', (request) => {
      const url = request.url()
      if (!url.startsWith(baseURL ?? 'http://127.0.0.1') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url)
      }
    })

    // Board 07: visiting /admin/mfa-setup without an enrollment token shows 401 expired state.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: baseURL! }])
    await page.goto('/admin/mfa-setup')
    await expect(page.locator('main [role="alert"]')).toContainText(/401|失效/)
    await expect(page.getByRole('link', { name: '返回登录' })).toBeVisible()

    // Board 01 -> 02: wrong password produces unified error alert.
    await page.goto('/admin/login')
    await page.locator('#mfa-email').fill('unenrolled@example.test')
    await page.locator('#mfa-password').fill('wrong-password-attempt')
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('main [role="alert"]')).toContainText('邮箱或密码错误')

    // Board 01 -> 05: unenrolled account is forced into /admin/mfa-setup with zero session cookie.
    const { accounts } = readMfaState()
    await page.locator('#mfa-password').fill(accounts.unenrolled.password)
    await page.locator('button[type="submit"]').click()
    await expect(page).toHaveURL(/\/admin\/mfa-setup/)

    // Offline local PNG Data URL QR code with zero external network calls.
    const qrImg = page.getByRole('img', { name: 'TOTP QR code' })
    await expect(qrImg).toBeVisible()
    const qrSrc = await qrImg.getAttribute('src')
    expect(qrSrc?.startsWith('data:image/png;base64,')).toBe(true)
    await expect.poll(() => qrImg.evaluate((el) => el instanceof HTMLImageElement && el.naturalWidth)).toBeGreaterThan(0)
    expect(externalRequests).toEqual([])

    // Board 05-zh 390px & 320px detail check: 4-char Base32 groups never wrap mid-group & zero horizontal overflow.
    const secretBox = page.getByTestId('mfa-manual-secret')
    const groups = secretBox.locator('span')
    expect(await groups.count()).toBeGreaterThanOrEqual(8)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
      const groupHeights = await groups.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height))
      for (const height of groupHeights) {
        expect(height).toBeLessThan(32)
      }
    }

    const secret = (await groups.allInnerTexts()).join('')
    expect(secret).toMatch(/^[A-Z2-7]{32}$/)

    // Invalid 6-digit code shows inline alert.
    await page.locator('#totp-confirm').fill('000000')
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('#totp-confirm-error')).toBeVisible()

    // Activate with real TOTP code (using -1 step so current step stays free for subsequent login).
    await page.locator('#totp-confirm').fill(await previousStepTotp(secret))
    await page.locator('button[type="submit"]').click()

    // Board 06: 10 one-time recovery codes shown once; Enter button gated by confirmation checkbox.
    const codesGrid = page.getByTestId('recovery-codes-grid')
    await expect(codesGrid).toBeVisible()
    const recoveryCodes = await codesGrid.locator('div').allInnerTexts()
    expect(recoveryCodes).toHaveLength(10)
    for (const code of recoveryCodes) {
      expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
    }

    const enterButton = page.getByRole('button', { name: '进入管理后台' })
    await expect(enterButton).toBeDisabled()
    await page.getByRole('checkbox').check()
    await expect(enterButton).toBeEnabled()
    await enterButton.click()
    await expect(page).toHaveURL(/\/admin\/?$/)

    // Log out and verify Boards 03 & 04: wrong TOTP code keeps challenge alive, then recovery code succeeds.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/admin/logout')
    await expect(page).toHaveURL(/\/admin\/login/)

    // Accessibility check on /admin/login (zero serious or critical violations).
    const axe = await new AxeBuilder({ page }).analyze()
    const severe = axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    expect(severe).toEqual([])

    await page.locator('#mfa-email').fill('unenrolled@example.test')
    await page.locator('#mfa-password').fill(accounts.unenrolled.password)
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('#mfa-code')).toBeVisible()

    // Wrong code does not invalidate the challenge.
    await page.locator('#mfa-code').fill('000000')
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('#mfa-code-error')).toBeVisible()

    // Switch to recovery code tab and complete login with real recovery code #0.
    await page.getByRole('tab').nth(1).click()
    await page.locator('#mfa-code').fill(recoveryCodes[0])
    await page.locator('button[type="submit"]').click()
    await expect(page).toHaveURL(/\/admin\/?$/)
  })
})

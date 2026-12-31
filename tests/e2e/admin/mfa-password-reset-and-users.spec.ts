import { expect, test } from '@playwright/test'
import { totp } from '../../../src/lib/mfa/totp'
import { readMfaState, signInPageWithMfaSession } from './mfa-helpers'

test.describe('HIY-9 TOTP password reset & Users Reset MFA modal', () => {
  test('resets password via /admin/forgot using a real recovery code without email (Boards 08-09)', async ({ page, baseURL }) => {
    const { accounts } = readMfaState()
    const newPassword = 'Reset-Password-HIY9-2026!'

    await page.context().addCookies([{ name: 'payload-lng', value: 'en', url: baseURL! }])
    await page.goto('/admin/forgot')
    await expect(page.getByText(/never uses email/i)).toBeVisible()

    // Short password rejected client-side.
    await page.locator('#reset-email').fill(accounts.forgotTarget.email)
    await page.locator('#reset-code').fill(accounts.forgotTarget.recoveryCodes[0])
    await page.locator('#reset-password').fill('short')
    await page.locator('#reset-confirm').fill('short')
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('main [role="alert"]')).toContainText(/at least 12 characters/i)

    // Unknown account returns unified anti-enumeration error.
    await page.locator('#reset-email').fill('nobody@example.test')
    await page.locator('#reset-password').fill(newPassword)
    await page.locator('#reset-confirm').fill(newPassword)
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('main [role="alert"]')).toContainText(/could not be completed/i)

    // Valid TOTP/recovery reset succeeds and reaches Board 09.
    await page.locator('#reset-email').fill(accounts.forgotTarget.email)
    await page.locator('#reset-code').fill(accounts.forgotTarget.recoveryCodes[0])
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('main [role="status"]')).toContainText(/invalidated/i)
    await page.getByRole('link', { name: 'Back to login' }).click()
    await expect(page).toHaveURL(/\/admin\/login/)

    // Sign in with the NEW password and a real TOTP code.
    await page.locator('#mfa-email').fill(accounts.forgotTarget.email)
    await page.locator('#mfa-password').fill(newPassword)
    await page.locator('button[type="submit"]').click()
    await expect(page.locator('#mfa-code')).toBeVisible()
    await page.locator('#mfa-code').fill(totp(accounts.forgotTarget.secret, Date.now()))
    await page.locator('button[type="submit"]').click()
    await expect(page).toHaveURL(/\/admin\/?$/)
  })

  test('renders Users read-only MFA status, native password field, and accessible Reset MFA modal (Board 14)', async ({ page, baseURL }) => {
    await signInPageWithMfaSession(page, 'admin', baseURL!)
    await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: baseURL! }])

    const listRes = await page.request.get('/api/users?where[email][equals]=reset-target@example.test')
    expect(listRes.ok()).toBeTruthy()
    const listData = (await listRes.json()) as { docs: Array<{ id: number; totpEnabled?: boolean; mfaEnrolledAt?: string }> }
    expect(listData.docs).toHaveLength(1)
    expect(listData.docs[0].totpEnabled).toBe(true)
    expect(typeof listData.docs[0].mfaEnrolledAt).toBe('string')

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`/admin/collections/users/${listData.docs[0].id}`)
    await expect(page.getByTestId('user-mfa-panel')).toBeVisible()
    await expect(page.getByTestId('user-totp-badge')).toHaveText('已绑定')
    await expect(page.getByTestId('user-mfa-enrolled-at')).not.toHaveText('—')

    // Native-styled newPassword field is present for disabled local strategy.
    const passwordInput = page.locator('#field-newPassword')
    await expect(passwordInput).toHaveAttribute('type', 'password')

    // Open real centered modal: verify role="dialog", aria-modal="true", initial focus on Cancel, Esc closes & returns focus.
    const trigger = page.getByRole('button', { name: '重置 MFA' })
    await trigger.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    const cancelBtn = dialog.getByRole('button', { name: '取消' })
    await expect(cancelBtn).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()

    // Check narrow 390px viewport has zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)

    // Re-open and confirm Reset MFA.
    await trigger.click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '确认重置 MFA' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('user-totp-badge')).toHaveText('未绑定')
    await expect(page.getByTestId('user-mfa-enrolled-at')).toHaveText('—')
  })
})

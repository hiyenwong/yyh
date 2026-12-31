import { expect, test } from '@playwright/test'
import { signInViaMfaUi } from './mfa-helpers'

test('an administrator can sign in and open user management', async ({ page }) => {
  await signInViaMfaUi(page, 'admin')
  await expect(page.getByRole('link', { name: 'View Website' })).toHaveAttribute('href', '/en')
  await page.goto('/admin/collections/users')
  await expect(page.getByText('admin@example.test', { exact: true })).toBeVisible()
  await page.goto('/admin/logout')
  await expect(page).toHaveURL(/\/admin\/login/)
  await page.goto('/admin/collections/users')
  await expect(page).toHaveURL(/\/admin\/login/)
  expect((await page.request.get('/api/users')).status()).toBe(403)
})

test('an editor can sign in and cannot open user management', async ({ page }) => {
  await signInViaMfaUi(page, 'editor')
  await page.goto('/admin/collections/users')
  await expect(page.getByText('admin@example.test', { exact: true })).toHaveCount(0)
  const response = await page.request.get('/api/users')
  expect(response.status()).toBe(403)
})

import { expect, test } from '@playwright/test'

test('an administrator can sign in and open user management', async ({ page }) => {
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('admin@example.test')
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_ADMIN_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  await expect(page.getByRole('link', { name: 'View Website / 查看官网' })).toHaveAttribute('href', '/zh')
  await page.goto('/admin/collections/users')
  await expect(page.getByText('admin@example.test', { exact: true })).toBeVisible()
  await page.goto('/admin/logout')
  await expect(page).toHaveURL(/\/admin\/login/)
  await page.goto('/admin/collections/users')
  await expect(page).toHaveURL(/\/admin\/login/)
  expect((await page.request.get('/api/users')).status()).toBe(403)
})

test('an editor can sign in and cannot open user management', async ({ page }) => {
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('editor@example.test')
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  await page.goto('/admin/collections/users')
  await expect(page.getByText('admin@example.test', { exact: true })).toHaveCount(0)
  const response = await page.request.get('/api/users')
  expect(response.status()).toBe(403)
})

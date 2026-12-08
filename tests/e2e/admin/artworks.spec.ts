import { expect, test } from '@playwright/test'

test('an editor can open the artwork catalogue', async ({ page }) => {
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('editor@example.test')
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  await page.goto('/admin/collections/artworks/create')
  await expect(page.getByLabel('Title', { exact: false }).first()).toBeVisible()
})

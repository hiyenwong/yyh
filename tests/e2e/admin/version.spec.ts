import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))

test('shows the running version on the dashboard and keeps it off the login page', async ({ page }) => {
  await page.goto('/admin/login')
  await expect(page.getByRole('button', { name: 'Login', exact: true })).toBeVisible()
  await expect(page.getByText(`v${version}`)).toHaveCount(0)

  await page.getByRole('combobox', { name: 'Interface language' }).selectOption('zh')
  await page.getByLabel('电子邮件').fill('editor@example.test')
  await page.getByLabel('密码', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)

  const release = page.getByText('网站版本')
  await expect(release).toBeInViewport()
  await expect(release).toHaveText(new RegExp(`^网站版本\\s*v${version.replaceAll('.', '\\.')} · [a-f0-9]{7,}$`))
  await page.screenshot({ path: 'test-results/admin-version.png' })
})

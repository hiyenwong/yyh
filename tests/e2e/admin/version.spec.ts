import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { test } from './archive-fixtures'
import { nextMfaFactor } from './mfa-helpers'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))

test('shows the running version on the dashboard and keeps it off the login page', async ({ page }) => {
  const factor = await nextMfaFactor('editor')
  await page.goto('/admin/login')
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible()
  await expect(page.getByText(`v${version}`)).toHaveCount(0)

  await page.getByRole('combobox', { name: 'Interface language' }).selectOption('zh')
  await page.locator('#mfa-email').fill(factor.email)
  await page.locator('#mfa-password').fill(factor.password)
  await page.getByRole('button', { name: '继续验证', exact: true }).click()
  await expect(page.locator('#mfa-code')).toBeVisible()
  if (factor.mode === 'recovery') await page.getByRole('tab').nth(1).click()
  await page.locator('#mfa-code').fill(factor.code)
  await page.getByRole('button', { name: '验证并进入后台', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)

  const release = page.getByText('网站版本')
  await expect(release).toBeInViewport()
  await expect(release).toHaveText(new RegExp(`^网站版本\\s*v${version.replaceAll('.', '\\.')} · [a-f0-9]{7,}$`))
  await page.screenshot({ path: 'test-results/admin-version.png' })
})

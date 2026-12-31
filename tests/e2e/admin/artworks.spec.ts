import { expect, test } from '@playwright/test'
import { signInPageWithMfaSession } from './mfa-helpers'

test('an editor can open the artwork catalogue', async ({ page }) => {
  await signInPageWithMfaSession(page, 'editor')
  await page.goto('/admin/collections/artworks/create')
  await expect(page.getByLabel('Title', { exact: false }).first()).toBeVisible()
})

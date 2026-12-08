import { expect, test } from '@playwright/test'

test('loads prototype artwork, filters works, and preserves filters in the viewer', async ({ page }) => {
  await page.goto('/en')
  const featured = page.getByRole('img', { name: 'Circle', exact: true }).first()
  await expect(featured).toBeVisible()
  await expect.poll(() => featured.evaluate((element) => element instanceof HTMLImageElement && element.naturalWidth))
    .toBeGreaterThan(0)
  await page.getByRole('link', { name: 'Works', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Abstract', exact: true }).check()
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page).toHaveURL(/genre=abstract/)
  await expect(page.getByRole('link', { name: /Landscape study/ })).toHaveCount(0)
  await page.getByRole('link', { name: /Abstract painting/ }).click()
  await expect(page).toHaveURL(/\/works\/abstract\?.*genre=abstract/)
  await expect(page.getByRole('heading', { name: 'Abstract painting' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page).not.toHaveURL(/\/works\/abstract\?/)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/works\?.*genre=abstract/)
})

test('returns an actual 404 for a missing work', async ({ page }) => {
  const response = await page.goto('/en/works/unpublished-example')
  expect(response?.status()).toBe(404)
})

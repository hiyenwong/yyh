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
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(page).not.toHaveURL(/\/works\/abstract\?/)
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/works\?.*genre=abstract/)
})

test('returns an actual 404 for a missing work', async ({ page }) => {
  const response = await page.goto('/en/works/unpublished-example')
  expect(response?.status()).toBe(404)
})

test('returns to the same scroll position after closing an artwork', async ({ page }) => {
  await page.setViewportSize({ width: 540, height: 500 })
  await page.goto('/en/works')
  const work = page.getByRole('link', { name: /Trees/ })
  await work.scrollIntoViewIfNeeded()
  await page.evaluate(() => {
    document.addEventListener('click', () => {
      sessionStorage.setItem('test:previous-scroll', String(window.scrollY))
    }, { capture: true, once: true })
  })
  await work.click()
  await expect(page.getByRole('heading', { name: 'Trees' })).toBeVisible()
  const previousScroll = await page.evaluate(() => Number(sessionStorage.getItem('test:previous-scroll')))
  expect(previousScroll).toBeGreaterThan(300)
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/works$/)
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - previousScroll)).toBeLessThan(5)
})

import { expect, test } from '@playwright/test'

test('follows the desktop MoDao composition for the catalogue, viewer and reading pages', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en/works')
  const catalogue = page.locator('[data-archive-page=works]')
  const form = await catalogue.locator('#works-filter').boundingBox()
  const masthead = await page.getByRole('link', { name: 'YU YOUHAN ARCHIVE', exact: true }).boundingBox()
  expect(form?.x).toBeGreaterThan(720)
  expect(Math.abs((form?.y ?? 0) - (masthead?.y ?? 0))).toBeLessThan(24)
  const cards = catalogue.getByRole('link').filter({ has: page.getByRole('img') })
  const firstRow = await Promise.all([0, 1, 2, 3, 4].map((index) => cards.nth(index).boundingBox()))
  expect(firstRow.slice(0, 4).map((card) => card?.y)).toEqual(Array(4).fill(firstRow[0]?.y))
  expect(firstRow[4]?.y).toBeGreaterThan(firstRow[0]?.y ?? 0)
  await page.goto('/en/works/landscape-study')
  await expect(page.getByRole('banner')).toBeHidden()
  const viewer = page.locator('[data-archive-page=viewer]')
  const art = await viewer.getByRole('img').boundingBox()
  const caption = await viewer.getByRole('heading', { level: 1 }).boundingBox()
  expect(art?.x).toBeGreaterThan(caption?.x ?? 0)
  await expect(page.getByRole('link', { name: 'Close' })).toBeVisible()
  await page.goto('/en/publications/exhibition-catalogue')
  await expect(page.getByRole('banner')).toBeHidden()
  for (const name of ['Unfold', 'Contents', 'Inside Pages', 'Back Cover']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  const pageWidth = await page.locator('[data-archive-page=detail]').boundingBox()
  expect(pageWidth?.width).toBeLessThan(700)
})

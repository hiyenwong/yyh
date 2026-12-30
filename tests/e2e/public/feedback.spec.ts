import { expect, test } from '@playwright/test'
import { bilingual, pageLocales } from './mode'

test('expands full exhibition body and rotates a single gallery without thumbnails', async ({ page }) => {
  await page.goto('/en/exhibitions/test-overflow-exhibition')
  const more = page.getByRole('button', { name: 'More', exact: true })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await expect(page.getByRole('button', { name: 'Collapse', exact: true })).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByText('Test paragraph 12:', { exact: false })).toBeVisible()
  const gallery = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Exhibition View', exact: true }) })
  await expect(gallery.getByRole('img')).toHaveCount(1)
  await expect(gallery.getByRole('img')).toHaveAttribute('alt', 'Test view 1')
  await expect(gallery.getByRole('img')).toHaveAttribute('alt', 'Test view 2', { timeout: 7000 })
  await gallery.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(gallery.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /Landscape study.*acrylic on canvas/ })).toBeVisible()
})

test('keeps the changed public layouts inside desktop and mobile viewports', async ({ page }) => {
  test.setTimeout(90_000)
  for (const locale of pageLocales) {
    for (const route of ['/works', '/works/landscape-study', '/timeline', '/timeline?types=artwork', '/about', '/exhibitions/early-experience-and-last-style', '/articles/yu-youhan-and-his-mountains', '/publications/exhibition-catalogue']) {
      await page.goto(`/${locale}${route}`)
      for (const width of [320, 375, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${locale}${route} at ${width}`).toBe(width)
      }
    }
  }
})

test('pins navigation and pagination, applies filters immediately and zooms artwork', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en/works')
  const header = page.getByRole('banner')
  const wordmark = header.getByRole('link', { name: 'YU YOUHAN ARCHIVE', exact: true })
  // The right edge of the header tools lines up with the wordmark: the language link, or the search icon once it is the last tool.
  const language = header.getByRole('link', { name: bilingual ? '中' : 'Search', exact: true })
  if (!bilingual) await expect(header.getByRole('link', { name: '中', exact: true })).toHaveCount(0)
  const mark = await wordmark.boundingBox()
  const lang = await language.boundingBox()
  expect(Math.abs((mark!.x + mark!.width) - (lang!.x + lang!.width))).toBeLessThan(2)
  await expect(header.getByRole('link', { name: 'About', exact: true })).toHaveCSS('color', 'rgb(96, 96, 96)')
  await expect(language).toHaveCSS('color', 'rgb(96, 96, 96)')
  await expect(header.getByRole('link', { name: 'Search', exact: true })).toHaveCSS('color', 'rgb(96, 96, 96)')
  const footer = page.getByRole('contentinfo')
  await expect(footer).toHaveCount(1)
  await expect(footer.getByRole('link', { name: '沪ICP备2026041489号', exact: true })).toBeVisible()
  await expect(footer.getByRole('link', { name: '沪公网安备 31011702892958号', exact: true })).toBeVisible()
  const pagination = page.getByRole('navigation', { name: 'Pagination' })
  const filterForm = page.locator('[data-archive-page=works] form')
  const sortBar = page.getByRole('group', { name: 'Sort by' })
  const beforePag = await pagination.boundingBox()
  const beforeForm = await filterForm.boundingBox()
  const beforeSort = await sortBar.boundingBox()
  await page.evaluate(() => window.scrollTo(0, 500))
  expect((await header.boundingBox())!.y).toBe(0)
  expect(Math.abs((await filterForm.boundingBox())!.y - beforeForm!.y)).toBeLessThanOrEqual(1)
  expect(Math.abs((await sortBar.boundingBox())!.y - beforeSort!.y)).toBeLessThanOrEqual(1)
  expect((await pagination.boundingBox())!.y).toBe(beforePag!.y)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.getByRole('checkbox', { name: 'Abstract', exact: true }).check()
  await expect(page).toHaveURL(/genre=abstract/)
  await page.getByRole('button', { name: /^Title/ }).click()
  await expect(page).toHaveURL(/sort=title-asc/)
  await page.goto('/en/works/landscape-study')
  await expect(page.getByRole('button', { name: 'Zoom out', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('125%')
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('100%')
  await expect(page.getByText('acrylic on canvas', { exact: true })).toBeVisible()
  await page.screenshot({ path: 'test-results/public/feedback-viewer.png' })
})

test('limits literature per year and keeps the About panels aligned', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en/timeline?types=article&articleKind=literature&brief=off')
  const group = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Undated', exact: true }) }).last().locator('[data-timeline-type=article]')
  await expect(group.locator('strong')).toHaveCount(2)
  await group.getByRole('link', { name: 'More', exact: true }).click()
  await expect(group.locator('strong')).toHaveCount(3)
  await page.goto('/en/about')
  const quotes = page.getByRole('heading', { name: 'quotes', exact: true }).locator('..')
  const quoteBox = await quotes.boundingBox()
  const photograph = await page.locator('main figure').first().boundingBox()
  const collection = await page.locator('main figure').nth(1).boundingBox()
  expect(Math.abs(quoteBox!.height - photograph!.height)).toBeLessThan(2)
  expect(Math.abs(collection!.height - photograph!.height)).toBeLessThan(2)
  expect(Math.abs(quoteBox!.y - (photograph!.y + photograph!.height / 2))).toBeLessThan(2)
  expect(collection!.y).toBeGreaterThan(photograph!.y + photograph!.height)
  for (const image of await page.locator('main img').all()) {
    await image.scrollIntoViewIfNeeded()
    await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  }
  await page.screenshot({ path: 'test-results/public/feedback-about.png', fullPage: true })
})

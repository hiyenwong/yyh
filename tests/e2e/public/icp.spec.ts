import { expect, test, type Page } from '@playwright/test'
import { pageLocales } from './mode'

const ICP_TEXT = '沪ICP备2026041489号'
const ICP_HREF = 'https://beian.miit.gov.cn/'

const shownRoutes = [
  '',
  '/works',
  '/timeline',
  '/timeline?types=exhibition',
  '/timeline?types=article',
  '/timeline?types=publication',
  '/about',
  '/search',
  '/search?q=landscape',
  '/search?q=absent-archive-query',
]

const hiddenRoutes = [
  '/works/landscape-study',
  '/exhibitions/early-experience-and-last-style',
  '/articles/yu-youhan-and-his-mountains',
  '/publications/exhibition-catalogue',
  '/articles/missing-article',
  '/no-such-page',
]

const icpLinks = (page: Page) => page.locator('a[href^="https://beian.miit.gov.cn"]')

for (const locale of pageLocales) {
  for (const route of shownRoutes) {
    test(`shows exactly one ICP record link on /${locale}${route}`, async ({ page }) => {
      await page.goto(`/${locale}${route}`)
      const links = icpLinks(page)
      await expect(links).toHaveCount(1)
      await expect(links).toHaveText(ICP_TEXT)
      await expect(links).toHaveAttribute('href', ICP_HREF)
      await expect(links).toHaveAttribute('target', '_blank')
      await expect(links).toHaveAttribute('rel', 'noopener noreferrer')
      await expect(links).toHaveAttribute('lang', 'zh-Hans')
      await expect(page.getByRole('contentinfo')).toHaveText(ICP_TEXT)
    })
  }

  for (const route of hiddenRoutes) {
    test(`hides the ICP record on /${locale}${route}`, async ({ page }) => {
      await page.goto(`/${locale}${route}`)
      await expect(page.locator('main')).toBeVisible()
      await expect(icpLinks(page)).toHaveCount(1)
      await expect(icpLinks(page)).toBeHidden()
    })
  }
}

for (const width of [375, 1024, 1440, 1920]) {
  test(`keeps the ICP link clear of and above the fixed pagination bar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/en/works')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const link = icpLinks(page)
    await expect(link).toBeVisible()
    const pagination = page.getByRole('navigation', { name: 'Pagination' })
    const linkBox = (await link.boundingBox())!
    const barBox = (await pagination.boundingBox())!
    expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(barBox.y)
    expect(linkBox.height).toBeGreaterThanOrEqual(44)
    await link.click({ trial: true })
  })
}

test('ICP link is centred, readable and shows hover and focus states', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en/about')
  const link = icpLinks(page)
  await expect(link).toHaveCSS('color', 'rgb(96, 96, 96)')
  await expect(link).toHaveCSS('font-size', '12px')
  const box = (await link.boundingBox())!
  expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(2)
  await link.hover()
  await expect(link).toHaveCSS('text-decoration-line', 'underline')
  await page.mouse.move(0, 0)
  await link.focus()
  await expect(link).toHaveCSS('outline-style', 'solid')
})

test.describe('touch tablet', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('keeps the ICP link clear of a pagination bar that wraps onto two rows', async ({ page }) => {
    await page.goto('/en/works', { waitUntil: 'networkidle' })
    const bar = page.getByRole('navigation', { name: 'Pagination' })
    // The fixture has one page; repeat its button to get the seven items a long catalogue shows.
    await bar.getByRole('link', { name: 'Page 1', exact: true }).evaluate((button) => {
      for (let count = 1; count < 7; count += 1) button.after(button.cloneNode(true))
    })
    expect((await bar.boundingBox())!.height).toBeGreaterThan(80)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const link = icpLinks(page)
    const linkBox = (await link.boundingBox())!
    expect(linkBox.y + linkBox.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)
    await link.click({ trial: true, position: { x: linkBox.width / 2, y: linkBox.height - 2 } })
  })
})

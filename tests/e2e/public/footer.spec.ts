import { expect, test, type Locator, type Page } from '@playwright/test'
import { pageLocales } from './mode'

const base = process.env.BASE_PATH ?? ''
const COPYRIGHT_TEXT = '© Copyright 2026 余友涵工作室'
const ICP_TEXT = '沪ICP备2026041489号'
const ICP_HREF = 'https://beian.miit.gov.cn/'
const GONGAN_TEXT = '沪公网安备 31011702892958号'
const GONGAN_HREF = 'https://beian.mps.gov.cn/#/query/webSearch?code=31011702892958'

const publicRoutes = [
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
  '/works/circle',
  '/exhibitions/early-experience-and-last-style',
  '/articles/yu-youhan-and-his-mountains',
  '/publications/exhibition-catalogue',
  '/articles/missing-article',
  '/no-such-page',
]

function boxesOverlap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1 && a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1
}

async function assertFooterComplete(page: Page, footer: Locator) {
  // Hard gate: zero duplicate footers and zero leftover interim .site-icp bar anywhere on the site.
  await expect(page.locator('footer')).toHaveCount(1)
  await expect(page.locator('.site-icp')).toHaveCount(0)
  await expect(page.locator('a[href^="https://beian.miit.gov.cn"]')).toHaveCount(1)
  await expect(page.locator('a[href^="https://beian.mps.gov.cn"]')).toHaveCount(1)
  await expect(footer).toHaveCount(1)
  await expect(footer).toBeVisible()
  await expect(footer.locator('[data-footer-item="copyright"]')).toHaveText(COPYRIGHT_TEXT)
  const icp = footer.locator('[data-footer-item="icp"]')
  const gongan = footer.locator('[data-footer-item="gongan"]')
  await expect(icp).toHaveText(ICP_TEXT)
  await expect(icp).toHaveAttribute('href', ICP_HREF)
  await expect(icp).toHaveAttribute('target', '_blank')
  await expect(icp).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(icp).toHaveAttribute('lang', 'zh-Hans')
  await expect(gongan).toHaveText(GONGAN_TEXT)
  await expect(gongan).toHaveAttribute('href', GONGAN_HREF)
  await expect(gongan).toHaveAttribute('target', '_blank')
  await expect(gongan).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(gongan).toHaveAttribute('lang', 'zh-Hans')
  expect(await footer.innerText()).not.toContain('31010402001234')
  const badge = gongan.locator('img')
  await expect(badge).toHaveAttribute('src', `${base}/beian-badge.png`)
  await expect(badge).toHaveAttribute('alt', '')
  await badge.scrollIntoViewIfNeeded()
  await expect.poll(() => badge.evaluate((image) => image instanceof HTMLImageElement && image.naturalWidth)).toBeGreaterThan(0)
}

for (const locale of pageLocales) {
  test(`shows a single unified copyright and dual-beian footer with zero duplicate filings on every public page (${locale})`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const route of publicRoutes) {
      await page.goto(`${base}/${locale}${route}`)
      await assertFooterComplete(page, page.getByRole('contentinfo'))
    }
  })

  test(`removes Contact Us from the About page and shows only the single unified footer (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${base}/${locale}/about`)
    await expect(page.locator('main a[href^="mailto:"]')).toHaveCount(0)
    await expect(page.getByText(/Contact Us|Contact the studio|联系工作室/i)).toHaveCount(0)
    await assertFooterComplete(page, page.getByRole('contentinfo'))
  })
}

for (const width of [375, 390, 1024, 1440, 1920]) {
  test(`keeps footer filing links clear of the fixed works pagination bar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(`${base}/en/works`)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const footer = page.getByRole('contentinfo')
    const pagination = page.getByRole('navigation', { name: 'Pagination' })
    const barBox = (await pagination.boundingBox())!
    for (const selector of ['[data-footer-item="icp"]', '[data-footer-item="gongan"]']) {
      const link = footer.locator(selector)
      await expect(link).toBeVisible()
      const linkBox = (await link.boundingBox())!
      expect(linkBox.y + linkBox.height, `${selector} at ${width}px`).toBeLessThanOrEqual(barBox.y + 1)
      expect(linkBox.height, `${selector} touch height`).toBeGreaterThanOrEqual(44)
      await link.click({ trial: true })
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  })
}

test.describe('touch tablet pagination anti-occlusion', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('keeps footer filing links clear of a two-row coarse-pointer pagination bar at 768px', async ({ page }) => {
    await page.goto(`${base}/en/works`, { waitUntil: 'networkidle' })
    const bar = page.getByRole('navigation', { name: 'Pagination' })
    await bar.getByRole('link', { name: 'Page 1', exact: true }).evaluate((button) => {
      for (let count = 1; count < 7; count += 1) button.after(button.cloneNode(true))
    })
    expect((await bar.boundingBox())!.height).toBeGreaterThan(80)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const barBox = (await bar.boundingBox())!
    for (const selector of ['[data-footer-item="icp"]', '[data-footer-item="gongan"]']) {
      const link = page.getByRole('contentinfo').locator(selector)
      const linkBox = (await link.boundingBox())!
      expect(linkBox.y + linkBox.height, selector).toBeLessThanOrEqual(barBox.y + 1)
      await link.click({ trial: true, position: { x: linkBox.width / 2, y: linkBox.height - 2 } })
    }
  })
})

for (const width of [390, 1440]) {
  test(`keeps artwork viewer controls and footer links completely unobstructed at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${base}/en/works/circle`)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const footer = page.getByRole('contentinfo')
    const icp = footer.locator('[data-footer-item="icp"]')
    const gongan = footer.locator('[data-footer-item="gongan"]')
    const zoom = page.getByRole('button', { name: 'Zoom in', exact: true })
    const close = page.getByRole('link', { name: 'Close', exact: true })
    const [icpBox, gonganBox, zoomBox, closeBox] = await Promise.all([
      icp.boundingBox(),
      gongan.boundingBox(),
      zoom.boundingBox(),
      close.boundingBox(),
    ])
    expect(boxesOverlap(icpBox!, zoomBox!)).toBe(false)
    expect(boxesOverlap(gonganBox!, zoomBox!)).toBe(false)
    expect(boxesOverlap(icpBox!, closeBox!)).toBe(false)
    expect(boxesOverlap(gonganBox!, closeBox!)).toBe(false)
    await icp.click({ trial: true })
    await gongan.click({ trial: true })
  })
}

test('wraps the three footer items cleanly without overlap on 390px mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${base}/en`)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const footer = page.getByRole('contentinfo')
  const [copyBox, icpBox, gonganBox] = await Promise.all([
    footer.locator('[data-footer-item="copyright"]').boundingBox(),
    footer.locator('[data-footer-item="icp"]').boundingBox(),
    footer.locator('[data-footer-item="gongan"]').boundingBox(),
  ])
  expect(boxesOverlap(copyBox!, icpBox!)).toBe(false)
  expect(boxesOverlap(copyBox!, gonganBox!)).toBe(false)
  expect(boxesOverlap(icpBox!, gonganBox!)).toBe(false)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('shows hover underline and visible keyboard focus outline on both filing links', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${base}/en/about`)
  const footer = page.getByRole('contentinfo')
  for (const selector of ['[data-footer-item="icp"]', '[data-footer-item="gongan"]']) {
    const link = footer.locator(selector)
    await link.hover()
    await expect(link).toHaveCSS('text-decoration-line', 'underline')
    await page.mouse.move(0, 0)
    await link.focus()
    await expect(link).toHaveCSS('outline-style', 'solid')
  }
})

test('matches 1920px desktop footer spacing, 4px badge gap, and seamless studio logo styling', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto(`${base}/en`)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const footer = page.getByRole('contentinfo')
  const gongan = footer.locator('[data-footer-item="gongan"]')
  await expect(gongan).toHaveCSS('column-gap', '4px')
  const homeMetrics = await page.evaluate(() => {
    const studio = document.querySelector('[data-home-section="studio"]')?.getBoundingClientRect()
    const badge = document.querySelector('footer [data-footer-item="gongan"] img')?.getBoundingClientRect()
    const logoImg = document.querySelector('[data-home-section="studio"] img')
    const logoStyle = logoImg ? getComputedStyle(logoImg) : null
    const docHeight = document.documentElement.scrollHeight
    return {
      studioToBadgeTop: studio && badge ? badge.top - studio.bottom : null,
      badgeBottomToDoc: badge ? docHeight - (badge.bottom + window.scrollY) : null,
      mixBlendMode: logoStyle?.mixBlendMode ?? null,
      objectFit: logoStyle?.objectFit ?? null,
    }
  })
  expect(homeMetrics.mixBlendMode).toBe('normal')
  expect(homeMetrics.objectFit).toBe('contain')
  expect(homeMetrics.studioToBadgeTop!).toBeGreaterThanOrEqual(44)
  expect(homeMetrics.studioToBadgeTop!).toBeLessThanOrEqual(52)
  expect(homeMetrics.badgeBottomToDoc!).toBeGreaterThanOrEqual(42)
  expect(homeMetrics.badgeBottomToDoc!).toBeLessThanOrEqual(48)

  await page.goto(`${base}/en/about`)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const aboutBadgeBottomToDoc = await page.evaluate(() => {
    const badge = document.querySelector('footer [data-footer-item="gongan"] img')?.getBoundingClientRect()
    return badge ? document.documentElement.scrollHeight - (badge.bottom + window.scrollY) : null
  })
  expect(aboutBadgeBottomToDoc!).toBeGreaterThanOrEqual(42)
  expect(aboutBadgeBottomToDoc!).toBeLessThanOrEqual(48)
})

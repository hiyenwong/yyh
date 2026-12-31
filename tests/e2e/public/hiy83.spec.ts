import { expect, test } from '@playwright/test'
import { pageLocales } from './mode'

for (const locale of pageLocales) {
  test(`HIY-83 shared masthead and timeline panel follow MoDao in ${locale}`, async ({ page }) => {
    test.setTimeout(90_000)
    for (const width of [375, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 1080 })
      let baseline = 0
      for (const route of ['works', 'timeline', 'about', '']) {
        await page.goto(route ? `/${locale}/${route}` : `/${locale}`)
        const title = page.locator('header > a').first()
        let box: { x: number; y: number; width: number; height: number } | null = null
        await expect.poll(async () => (box = await title.boundingBox())).not.toBeNull()
        if (route === 'works') baseline = box!.y
        expect(box!.y, `${width} ${route}`).toBeCloseTo(baseline, 1)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        if (route === 'timeline') {
          const filters = page.locator('[class*=historyFilters]')
          const button = filters.getByRole('link', { name: locale === 'zh' ? '1970 年代' : '1970s', exact: true })
          await expect(button).toHaveCSS('font-size', '18px')
          expect((await button.boundingBox())!.height).toBe(40)
          expect(await filters.locator('[class*=decades] a').evaluateAll((links) => links.every((link) => {
            const range = document.createRange()
            range.selectNodeContents(link)
            const text = range.getBoundingClientRect()
            const frame = link.getBoundingClientRect()
            return text.left >= frame.left + 1 && text.right <= frame.right - 1
          }))).toBe(true)
          if (width === 1920) {
            const panel = (await filters.boundingBox())!
            expect(panel.y).toBeCloseTo(44, 0)
            expect(panel.width).toBeCloseTo(890.4, 0)
            expect(panel.height).toBe(114)
            expect(panel.y + panel.height - ((await button.boundingBox())!.y + 40)).toBe(15)
            expect((await filters.getByRole('link', { name: /Clear Filter|清除筛选/ }).boundingBox())!.y).toBe(58)
          }
        }
      }
      // DC-009 (HIY-107): /search uses the standalone MoDao X-only shell (SiteHeader hidden, >=44x44 close link).
      await page.goto(`/${locale}/search`)
      await expect(page.getByRole('banner')).toBeHidden()
      const closeLink = page.getByRole('link', { name: locale === 'zh' ? '关闭' : 'Close', exact: true })
      await expect(closeLink).toBeVisible()
      const closeBox = (await closeLink.boundingBox())!
      expect(closeBox.width, `${width} search close width`).toBeGreaterThanOrEqual(44)
      expect(closeBox.height, `${width} search close height`).toBeGreaterThanOrEqual(44)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
  })

  for (const mode of ['disabled', 'delayed'] as const) {
    test(`HIY-83 All works on its first click with ${mode} scripts in ${locale}`, async ({ browser }) => {
      const context = await browser.newContext({ javaScriptEnabled: mode !== 'disabled', viewport: { width: 375, height: 844 } })
      let releaseScripts = () => {}
      const held = new Promise<void>((resolve) => { releaseScripts = resolve })
      if (mode === 'delayed') await context.route('**/*.js*', async (route) => {
        await held
        await route.continue().catch(() => {}) // The first-click document may already have replaced this request.
      })
      const page = await context.newPage()
      try {
        await page.goto(`/${locale}/works?genre=figure&medium=oil&sort=title-asc&perPage=40&page=2`, { waitUntil: 'domcontentloaded' })
        const all = page.getByRole('link', { name: locale === 'zh' ? '全部' : 'All', exact: true })
        await expect(all).toBeVisible()
        // Dispatch a real pointer click at the link center so WebKit does not stall on rAF stability while scripts are held.
        const box = (await all.boundingBox())!
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
        // Scripts were still held when the click fired; release now so WebKit can finish navigating to the new document.
        releaseScripts()
        await expect(page).toHaveURL(new RegExp(`/${locale}/works\\?sort=title-asc&perPage=40$`))
      } finally {
        releaseScripts()
        await context.unrouteAll({ behavior: 'ignoreErrors' })
        await context.close()
      }
    })
  }
}

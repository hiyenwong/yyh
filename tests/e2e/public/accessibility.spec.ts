import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { pageLocales } from './mode'

const sections = [
  '', '/works', '/works/circle', '/about', '/timeline',
  '/exhibitions/early-experience-and-last-style', '/articles/early-experience-exhibition-note',
  '/publications/exhibition-catalogue', '/search?q=catalogue',
]

for (const locale of pageLocales) {
  test(`archive pages have landmarks, accessible controls and no narrow-screen overflow in ${locale}`, async ({ page }) => {
    test.setTimeout(90_000)
    for (const section of sections) {
      await page.setViewportSize({ width: 320, height: 900 })
      const route = `/${locale}${section}`
      expect((await page.goto(route))?.status(), route).toBe(200)
      await expect(page.getByRole('main'), route).toBeVisible()
      for (const width of [320, 375, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} at ${width}px`).toBe(width)
      }
      await page.setViewportSize({ width: 320, height: 900 })
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(violations.filter(({ impact }) => impact === 'critical' || impact === 'serious')
        .map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), route).toEqual([])
    }
  })
}

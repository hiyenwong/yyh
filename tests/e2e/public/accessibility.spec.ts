import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const sections = [
  '', '/works', '/works/circle', '/about', '/timeline',
  '/exhibitions/early-experience-and-last-style', '/articles/early-experience-exhibition-note',
  '/publications/exhibition-catalogue', '/search?q=catalogue',
]

for (const locale of ['en', 'zh']) {
  test(`archive pages have landmarks, accessible controls and no narrow-screen overflow in ${locale}`, async ({ page }) => {
    test.setTimeout(90_000)
    for (const section of sections) {
      await page.setViewportSize({ width: 320, height: 900 })
      const route = `/${locale}${section}`
      expect((await page.goto(route))?.status(), route).toBe(200)
      await expect(page.getByRole('main'), route).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBe(320)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      expect(violations.filter(({ impact }) => impact === 'critical' || impact === 'serious')
        .map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) })), route).toEqual([])
    }
  })
}

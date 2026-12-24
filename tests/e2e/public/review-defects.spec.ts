import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

for (const locale of ['en', 'zh'] as const) {
  test(`timeline filter box lines up with the header on desktop in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`/${locale}/timeline`)
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--site-header-height'))).not.toBe('')
    const header = await page.locator('header').first().boundingBox()
    const filters = await page.locator('[class*=historyFilters]').boundingBox()
    expect(Math.abs(filters!.y - header!.y)).toBeLessThan(1)
    expect(Math.abs(filters!.y + filters!.height - (header!.y + header!.height))).toBeLessThan(1)
  })

  test(`closing a news article returns to the filtered timeline in ${locale}`, async ({ page }) => {
    for (const size of [{ width: 1440, height: 900 }, { width: 375, height: 800 }]) {
      await page.setViewportSize(size)
      await page.goto(`/${locale}/timeline?types=article&articleKind=news&brief=off`)
      await page.locator('main a[href*="/articles/early-experience-exhibition-note"]').click()
      await page.getByRole('link', { name: /Close and return|关闭，返回/ }).click()
      await expect(page).toHaveURL(new RegExp(`/${locale}/timeline\\?types=article&articleKind=news&brief=off$`))
    }
  })

  test(`a missing page has a title and no serious accessibility violations in ${locale}`, async ({ page }) => {
    for (const path of ['works/unpublished-example', 'articles/unpublished-example']) {
      const response = await page.goto(`/${locale}/${path}`)
      expect(response?.status()).toBe(404)
      await expect.poll(() => page.title()).not.toBe('')
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
      expect(violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').map(({ id }) => id)).toEqual([])
    }
  })

  test(`exhibition fallback labels curators, dates and venue correctly in ${locale}`, async ({ page }) => {
    await page.goto(`/${locale}/exhibitions/early-experience-and-last-style`)
    const byline = await page.locator('[class*=detailByline]').innerText()
    const zh = locale === 'zh'
    expect(byline).toContain(`${zh ? '策展人' : 'Curators'}: ${zh ? '刘鼎、卢迎华' : 'Liu Ding and Carol Yinghua Lu'}`)
    expect(byline).toContain(`${zh ? '日期' : 'Dates'}: 2025-03-14 – 2025-07-10`)
    expect(byline.match(zh ? /场馆/g : /Venue/g)).toHaveLength(1)
  })

  test(`About panels follow the 890:790 design ratio and the quotes top meets the photograph midpoint in ${locale}`, async ({ page }) => {
    for (const width of [768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/${locale}/about`)
      const quote = (await page.locator('[class*=aboutQuote]').boundingBox())!
      const photo = (await page.locator('main figure').first().boundingBox())!
      const collection = (await page.locator('main figure').nth(1).boundingBox())!
      expect(Math.abs(photo.width / photo.height - 890 / 790)).toBeLessThan(0.01)
      expect(Math.abs(quote.height - photo.height)).toBeLessThan(2)
      expect(Math.abs(collection.height - photo.height)).toBeLessThan(2)
      expect(Math.abs(quote.y - (photo.y + photo.height / 2))).toBeLessThan(2)
      expect(collection.y).toBeGreaterThanOrEqual(photo.y + photo.height)
    }
  })
}

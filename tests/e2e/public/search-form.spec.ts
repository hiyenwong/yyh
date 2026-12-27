import { expect, test } from '@playwright/test'

for (const [locale, button, heading] of [['en', 'Search', 'Search'], ['zh', '搜索', '搜索']] as const) {
  test.describe(`${locale} search form`, () => {
    test('submits with JavaScript to the results page', async ({ page }) => {
      await page.goto(`/${locale}/search`)
      await page.getByRole('searchbox').fill('Yu')
      await page.getByRole('button', { name: button, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/${locale}/search\\?q=Yu$`))
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    })

    test.describe('without JavaScript', () => {
      test.use({ javaScriptEnabled: false })
      test('submits to the results page', async ({ page }) => {
        await page.goto(`/${locale}/search`)
        await page.getByRole('searchbox').fill('Yu')
        await page.getByRole('button', { name: button, exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`/${locale}/search\\?q=Yu$`))
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
      })
    })
  })
}

import { expect, test } from '@playwright/test'
import { pageLocales } from './mode'

const basePath = process.env.E2E_PUBLIC_BASE_PATH ?? ''

for (const [locale, button, heading] of [['en', 'Search', 'Search'], ['zh', '搜索', '搜索']] as const) {
  test.describe(`${locale} search form`, () => {
    test.skip(!pageLocales.some((enabled) => enabled === locale), 'Locale is disabled in this public mode')
    test('submits with JavaScript to the results page', async ({ page }) => {
      await page.goto(`${basePath}/${locale}/search`)
      await page.getByRole('searchbox').fill('Yu')
      await page.getByRole('button', { name: button, exact: true }).click()
      await expect(page).toHaveURL(`${basePath}/${locale}/search?q=Yu`)
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    })

    test.describe('without JavaScript', () => {
      test.use({ javaScriptEnabled: false })
      test('submits to the results page', async ({ page }) => {
        await page.goto(`${basePath}/${locale}/search`)
        await page.getByRole('searchbox').fill('Yu')
        await page.getByRole('button', { name: button, exact: true }).click()
        await expect(page).toHaveURL(`${basePath}/${locale}/search?q=Yu`)
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
      })
    })
  })
}

for (const javaScriptEnabled of [true, false]) {
  test.describe(`base path regressions (JavaScript: ${javaScriptEnabled})`, () => {
    test.use({ javaScriptEnabled })
    test('preserves encoded search text and works filters', async ({ page }) => {
      await page.goto(`${basePath}/`)
      await expect(page).toHaveURL(`${basePath}/en`)
      await page.goto(`${basePath}/en/search`)
      await expect(page.locator('form[role="search"]')).toHaveAttribute('action', `${basePath}/en/search`)
      const query = 'Yu & circle + 中文'
      await page.getByRole('searchbox').fill(query)
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(query)
      expect(new URL(page.url()).pathname).toBe(`${basePath}/en/search`)
      await page.goto(`${basePath}/en/works`)
      await expect(page.locator('#works-filter')).toHaveAttribute('action', `${basePath}/en/works`)
      await page.getByRole('checkbox', { name: 'Abstract', exact: true }).check()
      if (!javaScriptEnabled) await page.getByRole('button', { name: 'Apply filters', exact: true }).click()
      await expect.poll(() => new URL(page.url()).searchParams.get('genre')).toBe('abstract')
      expect(new URL(page.url()).pathname).toBe(`${basePath}/en/works`)
      await expect(page.getByRole('link', { name: /Landscape study/ })).toHaveCount(0)
    })
  })
}

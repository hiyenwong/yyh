import { expect, test } from '@playwright/test'

test('redirects to English and preserves the current route while switching languages', async ({ page }) => {
  await page.goto('/?source=test')
  await expect(page).toHaveURL(/\/en\?source=test$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('link', { name: '中文' }).click()
  await expect(page).toHaveURL(/\/zh\?source=test$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
})

test('rejects unknown locales and keeps navigation usable at 320 pixels', async ({ page, browserName }) => {
  expect((await page.goto('/fr'))?.status()).toBe(404)
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/en')
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

import { expect, test } from '@playwright/test'
import { bilingual } from './mode'

test('redirects to English and, in the bilingual group, preserves the current route while switching languages', async ({ page }) => {
  await page.goto('/?source=test')
  await expect(page).toHaveURL(/\/en\?source=test$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('banner').getByRole('link', { name: 'YU YOUHAN ARCHIVE' })).toHaveAttribute('aria-current', 'page')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(nav.getByRole('link')).toHaveCount(4)
  await expect(nav.getByRole('link', { name: 'Biography' })).toHaveAttribute('href', '/en/timeline')
  await expect(nav.getByRole('link', { name: 'About' })).toHaveAttribute('href', '/en/about')
  if (bilingual) {
    await page.getByRole('link', { name: '中', exact: true }).click()
    await expect(page).toHaveURL(/\/zh\?source=test$/)
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans')
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('link')).toHaveCount(4)
    await expect(page.getByRole('banner').getByRole('link', { name: '余友涵档案' })).toHaveAttribute('aria-current', 'page')
    await page.getByRole('link', { name: 'EN', exact: true }).click()
    await expect(page).toHaveURL(/\/en\?source=test$/)
  } else {
    await expect(page.getByRole('banner').getByRole('link', { name: /^(中|EN)$/ })).toHaveCount(0)
  }
})

test('rejects unknown locales and keeps navigation usable at 320 pixels', async ({ page, browserName }) => {
  expect((await page.goto('/fr'))?.status()).toBe(404)
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/en')
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('translates the catalogue and keeps its filters when switching languages', async ({ page }) => {
  test.skip(!bilingual, 'bilingual group: needs the Chinese public pages')
  await page.goto('/en/works?genre=figure&sort=title-asc')
  await expect(page.getByRole('heading', { name: 'Works', exact: true })).toBeVisible()
  // The SSR Suspense fallback renders the language switch without the current
  // path/query; wait for hydration to replace its href before clicking.
  await expect(page.getByRole('link', { name: '中', exact: true })).toHaveAttribute('href', '/zh/works?genre=figure&sort=title-asc')
  await page.getByRole('link', { name: '中', exact: true }).click()
  await expect(page).toHaveURL(/\/zh\/works\?genre=figure&sort=title-asc$/)
  await expect(page.getByRole('heading', { name: '作品', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '人物', exact: true })).toBeChecked()
  await expect(page.getByRole('button', { name: /标题/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /应用/ })).toHaveCount(0)
})

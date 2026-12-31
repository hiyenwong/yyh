import { expect, test } from '@playwright/test'
import { bilingual } from './mode'

// Also run with BASE_PATH=/yyh: links and redirects must preserve the deployed prefix.
const base = process.env.BASE_PATH ?? ''
const LAWFUL_FOOTER_CHINESE = /余友涵工作室|沪ICP备2026041489号(?:-\d+)?|沪公网安备 31011702892958号/g
const missing = ['/en/no-such-page', '/en/no/such/deep/page', '/en/works/missing-work', '/en/articles/missing-article', '/fr/missing', '/missing', '/zh/preview/home', '/zh/preview/artworks/1', '/zh/preview/not-a-collection/1', '/zh/preview', '/zh/missing']

for (const path of missing) {
  test(`custom 404 keeps the public language: ${path}`, async ({ page, request }) => {
    const chinese = bilingual && path.startsWith('/zh/')
    const title = `${chinese ? '页面未找到' : 'Page not found'} | ${chinese ? '余友涵档案' : 'Yu Youhan Archive'}`
    const raw = await request.get(`${base}${path}`)
    expect(raw.status()).toBe(404)
    expect(await raw.text()).toContain(`<title>${title}</title>`)
    expect((await page.goto(`${base}${path}`))?.status()).toBe(404)
    await expect(page).toHaveTitle(title)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(bilingual ? 'Page not found / 页面未找到' : 'Page not found')
    await expect(page.getByRole('banner')).toBeVisible()
    await expect(page.getByRole('contentinfo')).toBeVisible()
    await expect(page.getByRole('contentinfo').getByRole('link', { name: '沪ICP备2026041489号', exact: true })).toBeVisible()
    await expect(page.getByRole('contentinfo').getByRole('link', { name: '沪公网安备 31011702892958号', exact: true })).toBeVisible()
    if (!bilingual) {
      expect(await page.locator('html').getAttribute('lang')).toBe('en')
      expect((await page.locator('body').innerText()).replace(LAWFUL_FOOTER_CHINESE, '')).not.toMatch(/\p{Script=Han}/u)
      await expect(page.locator(`a[href^="${base}/zh"]`)).toHaveCount(0)
    } else if (chinese) {
      await expect(page.getByRole('banner').getByRole('link', { name: '余友涵档案', exact: true })).toHaveAttribute('href', `${base}/zh`)
    }
    await page.getByRole('main').getByRole('link', { name: 'Home', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`${base}/en$`))
  })
}

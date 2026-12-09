import { expect, test } from '@playwright/test'

const pages = [
  { path: '/works/circle', schema: 'VisualArtwork', title: 'Circle', hasImage: true },
  { path: '/exhibitions/early-experience-and-last-style', schema: 'Event', title: 'Youhan and Yu Youhan', hasImage: true },
  { path: '/articles/yu-youhan-and-his-mountains', schema: 'Article', title: 'Yu Youhan and His Mountains', hasImage: false },
  { path: '/publications/exhibition-catalogue', schema: 'Book', title: 'Yu Youhan exhibition catalogue', hasImage: true },
]

test('publishes canonical, alternate-language and structured metadata on editorial detail pages', async ({ page }) => {
  for (const { path, schema, title, hasImage } of pages) {
    await page.goto(`/en${path}`)
    await expect(page).toHaveTitle(new RegExp(title))
    const canonical = page.locator('link[rel=canonical]')
    await expect(canonical).toHaveAttribute('href', new RegExp(`/en${path}$`))
    await expect(page.locator('link[rel=alternate][hreflang=en]')).toHaveAttribute('href', new RegExp(`/en${path}$`))
    await expect(page.locator('link[rel=alternate][hreflang="zh-Hans"]')).toHaveAttribute('href', new RegExp(`/zh${path}$`))
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', new RegExp(`/en${path}$`))
    if (hasImage) {
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/api\/prototype-image\//)
    }
    const json = await page.locator('script[type="application/ld+json"]').textContent()
    expect(JSON.parse(json ?? '')).toMatchObject({ '@type': schema, name: expect.stringContaining(title) })
  }
})

test('keeps the fixture site out of the sitemap and returns a useful editorial 404', async ({ page, request }) => {
  const robots = await request.get('/robots.txt')
  expect(await robots.text()).toContain('Disallow: /')
  const sitemap = await request.get('/sitemap.xml')
  expect(sitemap.ok()).toBeTruthy()
  expect(await sitemap.text()).not.toContain('<loc>')
  const response = await page.goto('/zh/articles/missing-article')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: /页面未找到/ })).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: '首页' })).toHaveAttribute('href', '/zh')
})

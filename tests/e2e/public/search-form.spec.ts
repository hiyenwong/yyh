import { expect, test } from '@playwright/test'
import { pageLocales } from './mode'

const basePath = process.env.E2E_PUBLIC_BASE_PATH ?? ''

for (const [locale, button, heading, closeLabel, categories] of [
  ['en', 'Search', 'Search', 'Close', { work: 'work', exhibition: 'exhibition', literature: 'literature', publication: 'publication', news: 'NEWS' }],
  ['zh', '搜索', '搜索', '关闭', { work: '作品', exhibition: '展览', literature: '文献', publication: '出版物', news: '新闻' }],
] as const) {
  test.describe(`${locale} search form`, () => {
    test.skip(!pageLocales.some((enabled) => enabled === locale), 'Locale is disabled in this public mode')
    test('submits with JavaScript to the results page', async ({ page }) => {
      await page.goto(`${basePath}/${locale}/search`)
      await expect(page.locator('[data-search-total]')).toHaveCount(0)
      await page.getByRole('searchbox').fill('Yu')
      await page.getByRole('button', { name: button, exact: true }).click()
      await expect(page).toHaveURL(`${basePath}/${locale}/search?q=Yu`)
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    })

    test('filters via In checkboxes in JS without sending requests when q is empty or invalid', async ({ page }) => {
      const searchRequests: string[] = []
      page.on('request', (req) => {
        if (req.url().includes(`/${locale}/search`) && req.url().includes('q=')) searchRequests.push(req.url())
      })
      await page.goto(`${basePath}/${locale}/search`)
      // Toggling checkboxes with blank or 1-char q must NOT trigger any request.
      await page.getByRole('checkbox', { name: categories.work, exact: true }).check()
      await page.getByRole('searchbox').fill('a')
      await page.getByRole('checkbox', { name: categories.news, exact: true }).check()
      await page.waitForTimeout(250)
      expect(searchRequests).toEqual([])
      expect(new URL(page.url()).searchParams.get('q')).toBeNull()

      // Now run a real query and verify instant JS checkbox filtering.
      const term = locale === 'zh' ? '余友涵' : 'Yu'
      await page.goto(`${basePath}/${locale}/search?q=${encodeURIComponent(term)}`)
      await expect(page.locator('[data-search-total]')).toBeVisible()
      await expect(page.locator('[data-search-category="exhibition"]')).toHaveCount(3)
      await expect(page.locator('[data-search-category="literature"]').first()).toBeVisible()
      await expect(page.locator('[data-search-category="publication"]')).toHaveCount(2)

      // Check exhibition only -> instant update, hides other categories.
      await page.getByRole('checkbox', { name: categories.exhibition, exact: true }).check()
      await expect.poll(() => new URL(page.url()).searchParams.getAll('in')).toEqual(['exhibition'])
      await expect(page.locator('[data-search-category="exhibition"]')).toHaveCount(3)
      await expect(page.locator('[data-search-category="literature"]')).toHaveCount(0)
      await expect(page.locator('[data-search-category="publication"]')).toHaveCount(0)
      await expect(page.locator('[data-search-total]')).toContainText('3')

      // Add publication -> multi-select OR.
      await page.getByRole('checkbox', { name: categories.publication, exact: true }).check()
      await expect.poll(() => new URL(page.url()).searchParams.getAll('in')).toEqual(['exhibition', 'publication'])
      await expect(page.locator('[data-search-category="exhibition"]')).toHaveCount(3)
      await expect(page.locator('[data-search-category="publication"]')).toHaveCount(2)
      await expect(page.locator('[data-search-total]')).toContainText('5')

      // Uncheck all -> restores all categories.
      await page.getByRole('checkbox', { name: categories.exhibition, exact: true }).uncheck()
      await page.getByRole('checkbox', { name: categories.publication, exact: true }).uncheck()
      await expect.poll(() => new URL(page.url()).searchParams.getAll('in')).toEqual([])
      await expect(page.locator('[data-search-category="literature"]').first()).toBeVisible()
    })

    test('renders MoDao standalone X shell, supports comma and repeated in params, ignores unknown tokens, and returns cleanly via X', async ({ page }) => {
      await page.setViewportSize({ width: 1920, height: 1080 })
      // Navigate from /works via header search icon so ?back= is set and preserved.
      await page.goto(`${basePath}/${locale}/works`)
      await page.getByRole('banner').getByRole('link', { name: button, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`${basePath}/${locale}/search\\?back=`))
      await expect(page.getByRole('banner')).toBeHidden()

      const closeLink = page.getByRole('link', { name: closeLabel, exact: true })
      await expect(closeLink).toHaveAttribute('href', `${basePath}/${locale}/works`)

      // Comma-separated in= + unknown token ignored on page.
      const term = locale === 'zh' ? '早期' : 'early'
      await page.goto(`${basePath}/${locale}/search?q=${encodeURIComponent(term)}&in=exhibition,news,unknown`)
      await expect(page.locator('[data-search-category="exhibition"]')).toHaveCount(1)
      await expect(page.locator('[data-search-category="news"]')).toHaveCount(1)
      await expect(page.getByRole('checkbox', { name: categories.exhibition, exact: true })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: categories.news, exact: true })).toBeChecked()

      // Verify 1920px centered 890px column geometry (x=515..1405).
      const columnBox = (await page.locator('[data-archive-page="search"]').boundingBox())!
      expect(Math.abs(columnBox.width - 890)).toBeLessThanOrEqual(2)
      expect(Math.abs(columnBox.x - 515)).toBeLessThanOrEqual(2)

      // Repeated in= params produce the same results in fixed MoDao order (exhibition before NEWS).
      await page.goto(`${basePath}/${locale}/search?q=${encodeURIComponent(term)}&in=news&in=exhibition`)
      const order = await page.locator('[data-search-category]').evaluateAll((els) => els.map((el) => el.getAttribute('data-search-category')))
      expect(order).toEqual(['exhibition', 'news'])

      // Malicious external back param falls back safely to /{locale}.
      await page.goto(`${basePath}/${locale}/search?back=https://evil.example/phish`)
      await expect(page.getByRole('link', { name: closeLabel, exact: true })).toHaveAttribute('href', `${basePath}/${locale}`)

      // Invalid q hides Total Result.
      await page.goto(`${basePath}/${locale}/search?q=a`)
      await expect(page.locator('[data-search-total]')).toHaveCount(0)
    })

    test.describe('without JavaScript', () => {
      test.use({ javaScriptEnabled: false })
      test('submits query and In checkboxes to the results page', async ({ page }) => {
        await page.goto(`${basePath}/${locale}/search`)
        await page.getByRole('searchbox').fill('Yu')
        await page.getByRole('button', { name: button, exact: true }).click()
        await expect(page).toHaveURL(`${basePath}/${locale}/search?q=Yu`)
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()

        // No-JS category filtering via GET form submit.
        const term = locale === 'zh' ? '余友涵' : 'Yu'
        await page.getByRole('searchbox').fill(term)
        await page.getByRole('checkbox', { name: categories.exhibition, exact: true }).check()
        await page.getByRole('button', { name: button, exact: true }).click()
        await expect.poll(() => new URL(page.url()).searchParams.getAll('in')).toEqual(['exhibition'])
        expect(new URL(page.url()).pathname).toBe(`${basePath}/${locale}/search`)
        await expect(page.locator('[data-search-category="exhibition"]')).toHaveCount(3)
        await expect(page.locator('[data-search-category="publication"]')).toHaveCount(0)
      })
    })
  })
}

test('keeps <=768px interactive controls at >=44x44px touch targets and stacks <=390px cleanly without overflow', async ({ page }) => {
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${basePath}/en/search?q=landscape`)
    const closeBox = (await page.getByRole('link', { name: 'Close', exact: true }).boundingBox())!
    const submitBox = (await page.getByRole('button', { name: 'Search', exact: true }).boundingBox())!
    const inputBox = (await page.getByRole('searchbox').boundingBox())!
    expect(closeBox.width, `close w at ${width}`).toBeGreaterThanOrEqual(44)
    expect(closeBox.height, `close h at ${width}`).toBeGreaterThanOrEqual(44)
    expect(submitBox.width, `submit w at ${width}`).toBeGreaterThanOrEqual(44)
    expect(submitBox.height, `submit h at ${width}`).toBeGreaterThanOrEqual(44)
    expect(inputBox.height, `input h at ${width}`).toBeGreaterThanOrEqual(44)
    for (const label of ['work', 'exhibition', 'literature', 'publication', 'NEWS']) {
      const box = (await page.locator('label', { hasText: label }).boundingBox())!
      expect(box.width, `${label} w at ${width}`).toBeGreaterThanOrEqual(44)
      expect(box.height, `${label} h at ${width}`).toBeGreaterThanOrEqual(44)
    }
    if (width <= 390) {
      const thumbBox = (await page.locator('[data-search-thumb="work"]').first().boundingBox())!
      const metaBox = (await page.locator('[data-search-category="work"] [class*=resultMeta]').first().boundingBox())!
      expect(thumbBox.y + thumbBox.height, `stacked at ${width}`).toBeLessThanOrEqual(metaBox.y + 1)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `overflow at ${width}`).toBe(width)
  }
})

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

import { expect, test } from '@playwright/test'
import { bilingual, pageLocales } from '../public/mode'

const basePath = process.env.E2E_PUBLIC_BASE_PATH ?? process.env.BASE_PATH ?? ''

// RFC 5737 TEST-NET-1 addresses isolate each browser project and test case from shared rate-limit state.
function clientIp(browserName: string, slot: number): string {
  const browserOffset = browserName === 'chromium' ? 100 : browserName === 'firefox' ? 140 : 180
  return `192.0.2.${browserOffset + slot}`
}

/** Avoid splitting a 30-request burst across a wall-clock minute boundary (MinuteBudget resets per minute). */
async function waitForMinuteWindow(): Promise<void> {
  const msIntoMinute = Date.now() % 60_000
  if (msIntoMinute > 48_000) {
    await new Promise((resolve) => setTimeout(resolve, 60_000 - msIntoMinute + 150))
  }
}

for (const [index, locale] of (['en', 'zh'] as const).entries()) {
  test.describe(`${locale} search rate limit`, () => {
    test.skip(!pageLocales.some((enabled) => enabled === locale), 'Locale is disabled in this public mode')

    test('counts 30 direct HTTP searches with q and renders 429 on the 31st while preserving q on retry', async ({ page, request, browserName }) => {
      test.setTimeout(90_000)
      await waitForMinuteWindow()
      const headers = { 'x-real-ip': clientIp(browserName, 1 + index) }

      // Count via direct HTTP requests so Chromium's first-visit Critical-CH retry cannot double-count a visit.
      for (let i = 1; i <= 30; i++) {
        const res = await request.get(`${basePath}/${locale}/search?q=catalogue`, { headers })
        expect(res.status(), `request ${i} should stay within the 30/min budget`).toBe(200)
      }

      const queryPath = `${basePath}/${locale}/search?q=Yu+%26+circle&page=2`
      const limitedHttp = await request.get(queryPath, { headers })
      expect(limitedHttp.status()).toBe(429)
      const retryAfter = Number(limitedHttp.headers()['retry-after'])
      expect(retryAfter).toBeGreaterThanOrEqual(1)
      expect(retryAfter).toBeLessThanOrEqual(60)
      expect(limitedHttp.headers()['content-type']).toContain('text/html')
      expect(limitedHttp.headers()['cache-control']).toContain('no-store')
      expect(limitedHttp.headers()['x-robots-tag']).toBe('noindex')
      expect(limitedHttp.headers()['content-security-policy']).toContain("default-src 'none'")
      const rawHtml = await limitedHttp.text()
      expect(rawHtml).not.toMatch(/class="reference"|<meta http-equiv="refresh"|<script/i)

      // Browser check for the rendered 429 page, publicLocales copy, and Retry preserving q and basePath.
      await page.setExtraHTTPHeaders(headers)
      const browserResponse = await page.goto(queryPath)
      expect(browserResponse?.status()).toBe(429)

      const zhPrimary = bilingual && locale === 'zh'
      await expect(page.locator('html')).toHaveAttribute('lang', zhPrimary ? 'zh-Hans' : 'en')
      await expect(page).toHaveTitle(zhPrimary ? '搜索过于频繁 | 余友涵档案' : 'Too many searches | Yu Youhan Archive')
      await expect(page.locator('.reference')).toHaveCount(0)
      await expect(page.locator('meta[http-equiv="refresh"]')).toHaveCount(0)
      await expect(page.locator('script')).toHaveCount(0)

      const bodyText = await page.locator('body').innerText()
      if (bilingual) {
        expect(bodyText).toContain('Too many searches')
        expect(bodyText).toContain('Please wait about a minute, then try again.')
        expect(bodyText).toContain('搜索过于频繁')
        expect(bodyText).toContain('请等约一分钟后再试。')
        if (zhPrimary) {
          expect(bodyText.indexOf('搜索过于频繁')).toBeLessThan(bodyText.indexOf('Too many searches'))
        } else {
          expect(bodyText.indexOf('Too many searches')).toBeLessThan(bodyText.indexOf('搜索过于频繁'))
        }
        await expect(page.locator(`a[href="${basePath}/en"]`).first()).toBeVisible()
        await expect(page.locator(`a[href="${basePath}/zh"]`).first()).toBeVisible()
      } else {
        expect(bodyText).toContain('Too many searches')
        expect(bodyText).toContain('Please wait about a minute, then try again.')
        expect(bodyText).not.toMatch(/\p{Script=Han}/u)
        await expect(page.locator(`a[href="${basePath}/zh"]`)).toHaveCount(0)
      }

      const retryLink = page.getByRole('link', { name: zhPrimary ? '重试' : 'Try again', exact: true })
      await expect(retryLink).toHaveAttribute('href', queryPath)
      const [retryResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes(`${basePath}/${locale}/search`) && res.request().isNavigationRequest()),
        retryLink.click(),
      ])
      expect(retryResponse.status()).toBe(429)
      const currentUrl = new URL(page.url())
      expect(currentUrl.pathname).toBe(`${basePath}/${locale}/search`)
      expect(currentUrl.searchParams.get('q')).toBe('Yu & circle')
      expect(currentUrl.searchParams.get('page')).toBe('2')

      const homeLink = page.getByRole('link', { name: zhPrimary ? '返回首页' : 'Back to home', exact: true })
      await expect(homeLink).toHaveAttribute('href', `${basePath}/${locale}`)
      await homeLink.click()
      await expect(page).toHaveURL(new RegExp(`${basePath}/${locale}$`))
    })
  })
}

test('40 consecutive no-q search page visits in the browser all return 200 without consuming search quota', async ({ page, request, browserName }) => {
  test.setTimeout(120_000)
  const headers = { 'x-real-ip': clientIp(browserName, 10) }
  await page.setExtraHTTPHeaders(headers)

  const variants = ['', '?q=', '?page=2']
  for (let i = 0; i < 40; i++) {
    const res = await page.goto(`${basePath}/en/search${variants[i % variants.length]}`, { waitUntil: 'domcontentloaded' })
    expect(res?.status(), `no-q browser visit ${i + 1} should return 200`).toBe(200)
  }
  await expect(page.getByRole('heading', { name: 'Search', exact: true })).toBeVisible()

  // The 30/min search quota is still completely intact after 40 blank visits.
  await waitForMinuteWindow()
  for (let i = 1; i <= 30; i++) {
    const res = await request.get(`${basePath}/en/search?q=catalogue`, { headers })
    expect(res.status(), `post-blank search ${i} should return 200`).toBe(200)
  }
  expect((await request.get(`${basePath}/en/search?q=catalogue`, { headers })).status()).toBe(429)
})

test('counts spoofed prefetch headers and shares quota with /api/search JSON 429', async ({ request, browserName }) => {
  test.setTimeout(90_000)
  await waitForMinuteWindow()
  const baseHeaders = { 'x-real-ip': clientIp(browserName, 20) }
  const spoofedPrefetch = {
    ...baseHeaders,
    'next-router-prefetch': '1',
    purpose: 'prefetch',
    'sec-purpose': 'prefetch',
    rsc: '1',
  }

  // maxRedirects: 0 prevents Playwright from following Next's internal _rsc redirect so each iteration is exactly 1 HTTP request.
  for (let i = 1; i <= 30; i++) {
    const res = await request.get(`${basePath}/en/search?q=catalogue`, { headers: spoofedPrefetch, maxRedirects: 0 })
    expect(res.status(), `spoofed prefetch request ${i} should stay within budget`).toBeLessThan(400)
  }
  expect((await request.get(`${basePath}/en/search?q=catalogue`, { headers: spoofedPrefetch, maxRedirects: 0 })).status()).toBe(429)
  expect((await request.get(`${basePath}/en/search?q=catalogue`, { headers: baseHeaders })).status()).toBe(429)

  // /api/search shares the same search quota and still answers with JSON 429.
  const apiLimited = await request.get(`${basePath}/api/search?q=catalogue`, { headers: baseHeaders })
  expect(apiLimited.status()).toBe(429)
  expect(apiLimited.headers()['content-type']).toContain('application/json')
  expect(Number(apiLimited.headers()['retry-after'])).toBeGreaterThanOrEqual(1)
  expect(await apiLimited.json()).toEqual({ error: 'Too many requests' })

  // Blank search page visits remain allowed even after quota exhaustion.
  expect((await request.get(`${basePath}/en/search`, { headers: baseHeaders })).status()).toBe(200)
})

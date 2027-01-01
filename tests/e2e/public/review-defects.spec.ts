import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { bilingual, pageLocales } from './mode'

for (const locale of pageLocales) {
  test(`timeline filter box lines up with the header on desktop in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`/${locale}/timeline`)
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--site-header-height'))).not.toBe('')
    const header = await page.locator('header').first().boundingBox()
    const filters = await page.locator('[class*=historyFilters]').boundingBox()
    expect(filters!.y).toBe(44)
    expect(filters!.y + filters!.height).toBeLessThanOrEqual(header!.y + header!.height)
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
    expect(byline).toContain(`${zh ? '日期' : 'Dates'}: ${zh ? '2025年3月14日 – 7月10日' : 'March 14 – July 10, 2025'}`)
    expect(byline.match(zh ? /场馆/g : /Venue/g)).toHaveLength(1)
  })

  test(`About panels follow the 890:790 design ratio and the quotes top meets the photograph midpoint in ${locale}`, async ({ page }) => {
    for (const width of [768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/${locale}/about`)
      const quote = (await page.locator('[data-section="quotes"]').boundingBox())!
      const photo = (await page.locator('[data-section="photograph"]').boundingBox())!
      const collection = (await page.locator('[data-section="collection"]').boundingBox())!
      expect(Math.abs(photo.width / photo.height - 890 / 790)).toBeLessThan(0.01)
      expect(Math.abs(quote.height - photo.height)).toBeLessThan(2)
      expect(Math.abs(collection.height - photo.height)).toBeLessThan(2)
      expect(Math.abs(quote.y - (photo.y + photo.height / 2))).toBeLessThan(2)
      expect(collection.y).toBeGreaterThanOrEqual(photo.y + photo.height)
      // DC-010 N=1: the single image sits in a centred 1:1 slot at 45% of the gallery.
      for (const section of ['photograph', 'collection']) {
        const frame = page.locator(`[data-section="${section}"] [class*=aboutPhotoFrame]`)
        await expect(frame).toBeVisible()
        const box = (await frame.boundingBox())!
        const gallery = (await page.locator(`[data-section="${section}"] [class*=aboutGallery]`).boundingBox())!
        expect(Math.abs(box.width / box.height - 1)).toBeLessThan(0.01)
        expect(Math.abs(box.width / gallery.width - 0.45)).toBeLessThan(0.02)
        expect(Math.abs(box.x + box.width / 2 - (gallery.x + gallery.width / 2))).toBeLessThan(1)
      }
    }
  })
  // PROD-01: a label wider than the year column ("Undated", "日期未录", a year range) must never run into the entries.
  test(`timeline year labels never overlap or clip the entries beside them in ${locale}`, async ({ page }) => {
    for (const width of [1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      for (const query of ['', '?types=article&articleKind=literature&brief=off', '?types=exhibition&brief=off']) {
        await page.goto(`/${locale}/timeline${query}`)
        const rows = await page.evaluate(() => [...document.querySelectorAll('[class*=timelineRow]')].map((row) => {
          const label = row.querySelector('h2')!
          const content = label.nextElementSibling!
          const text = document.createRange()
          text.selectNodeContents(label)
          const [textBox, labelBox, contentBox] = [text.getBoundingClientRect(), label.getBoundingClientRect(), content.getBoundingClientRect()]
          return {
            label: label.textContent, sideBySide: Math.abs(contentBox.top - labelBox.top) < 40,
            gap: contentBox.left - textBox.right, clipped: label.scrollWidth - label.clientWidth,
          }
        }))
        expect(rows.length).toBeGreaterThan(0)
        for (const row of rows.filter(({ sideBySide }) => sideBySide)) {
          expect(row.gap, `${row.label} at ${width}px ${query}`).toBeGreaterThanOrEqual(0)
          expect(row.clipped, `${row.label} at ${width}px ${query}`).toBeLessThanOrEqual(1)
        }
      }
    }
  })

  // PROD-02: the first HTML response and the hydrated page must carry the same localised 404 title.
  test(`missing pages share one localised title before and after hydration in ${locale}`, async ({ page, request }) => {
    const zh = locale === 'zh'
    const expected = `${zh ? '页面未找到' : 'Page not found'} | ${zh ? '余友涵档案' : 'Yu Youhan Archive'}`
    for (const path of ['works/unpublished-example', 'articles/unpublished-example', 'no-such-section/no-such-page']) {
      const raw = await request.get(`/${locale}/${path}`, { headers: { 'user-agent': 'Googlebot/2.1' } })
      expect(raw.status(), path).toBe(404)
      const html = await raw.text()
      expect(html.match(/<title[^>]*>([^<]*)<\/title>/)?.[1], path).toBe(expected)
      expect(html, path).toContain('name="robots" content="noindex"')
      await page.goto(`/${locale}/${path}`)
      await expect.poll(() => page.title(), path).toBe(expected)
      await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
    }
  })
}

// PROD-06: without an icon link, browsers ask the site root for /favicon.ico, which is outside the app and 404s in production.
test('every public page declares its own icon so browsers never request the root favicon', async ({ page, request }) => {
  const rootRequests: string[] = []
  page.on('request', (item) => { if (new URL(item.url()).pathname === '/favicon.ico') rootRequests.push(item.url()) })
  for (const path of ['/en', ...(bilingual ? ['/zh/works'] : []), '/en/works/unpublished-example']) {
    await page.goto(path)
    const href = await page.locator('link[rel~=icon]').first().getAttribute('href')
    expect(href, path).toBeTruthy()
    const icon = await request.get(new URL(href!, page.url()).toString())
    expect(icon.status(), href!).toBe(200)
    expect(icon.headers()['content-type']).toMatch(/^image\//)
  }
  expect(rootRequests).toEqual([])
})

// PROD-07: MoDao language switch ('中' / 'EN'), singular timeline labels + sr-only headings, 6 MoDao text updates, and DC-001 #606060 preservation.
test('matches MoDao wording across header, timeline, about and details while preserving DC-001 #606060 (PROD-07)', async ({ page }) => {
  await page.goto('/en/timeline')
  const header = page.getByRole('banner')
  if (bilingual) {
    const langEn = header.getByRole('link', { name: '中', exact: true })
    await expect(langEn).toBeVisible()
    await expect(langEn).toHaveCSS('color', 'rgb(96, 96, 96)')
  }
  await expect(header.getByRole('link', { name: 'Works', exact: true })).toHaveCSS('color', 'rgb(96, 96, 96)')
  await expect(header.getByRole('link', { name: 'Search', exact: true })).toHaveCSS('color', 'rgb(96, 96, 96)')

  const sidebarLinks = await page.locator('aside a').allInnerTexts()
  expect(sidebarLinks.map((text) => text.trim())).toEqual([
    'brief',
    'biography',
    'exhibition',
    'literature',
    'publication',
    'NEWS',
    'works',
  ])
  await expect(page.getByRole('link', { name: '2020 - Recent', exact: true })).toBeVisible()

  await page.goto('/en/timeline?types=exhibition,publication&brief=off')
  await expect(page.getByRole('heading', { name: 'exhibition', exact: true }).first()).toBeAttached()
  await expect(page.getByRole('heading', { name: 'publication', exact: true }).first()).toBeAttached()

  if (bilingual) {
    await header.getByRole('link', { name: '中', exact: true }).click()
    await expect(page).toHaveURL(/\/zh\/timeline/)
    const langZh = header.getByRole('link', { name: 'EN', exact: true })
    await expect(langZh).toBeVisible()
    await expect(langZh).toHaveCSS('color', 'rgb(96, 96, 96)')
    await expect(header.getByRole('link', { name: '作品', exact: true })).toHaveCSS('color', 'rgb(96, 96, 96)')
    await expect(header.getByRole('link', { name: '搜索', exact: true })).toHaveCSS('color', 'rgb(96, 96, 96)')
  }

  await page.goto('/en/about')
  await expect(page.locator('[data-section="photograph"] h2')).toHaveText('photograph')
  await expect(page.locator('[data-section="collection"] h2')).toHaveText('collection')
  await expect(page.locator('[data-section="quotes"] h2')).toHaveText('quotes')

  await page.goto('/en/articles/yu-youhan-and-his-mountains')
  await expect(page.locator('[class*=detailByline]')).toHaveText('Author: Zhao Chuan, 2004')
  if (bilingual) {
    await page.goto('/zh/articles/yu-youhan-and-his-mountains')
    await expect(page.locator('[class*=detailByline]')).toHaveText('作者: 赵川, 2004')
  }
})

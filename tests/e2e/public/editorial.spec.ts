import { expect, test } from '@playwright/test'
import { bilingual } from './mode'

test('uses the exhibition facet and opens gallery images by keyboard', async ({ page }) => {
  await page.goto('/en')
  await page.getByRole('navigation').getByRole('link', { name: 'Exhibition' }).click()
  await expect(page).toHaveURL(/timeline\?types=exhibition/)
  await page.getByRole('link', { name: /Youhan and Yu Youhan/ }).click()
  await expect(page.getByRole('heading', { name: /Youhan and Yu Youhan/ })).toBeVisible()
  const gallery = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Exhibition View', exact: true }) })
  await gallery.getByRole('button', { name: 'Enlarge image', exact: true }).press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog').getByRole('img', { name: 'Installation view' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('searches across archive sections and displays the Chinese biography', async ({ page }) => {
  await page.goto('/en/search')
  await page.getByRole('searchbox', { name: 'Search:' }).fill('catalogue')
  await page.getByRole('search').getByRole('button', { name: 'Search' }).click()
  await expect(page.getByText('Total Result: 1', { exact: true })).toBeVisible()
  await expect(page.locator('[data-search-category="publication"]')).toContainText('publication:')
  await page.getByRole('link', { name: /exhibition catalogue/ }).click()
  await expect(page).toHaveURL(/\/en\/publications\/exhibition-catalogue$/)
  await expect(page.getByRole('heading', { name: 'Yu Youhan exhibition catalogue', level: 1 })).toBeVisible()
  if (bilingual) {
    await page.goto('/zh/about')
    await expect(page.getByRole('heading', { name: '余友涵' })).toBeVisible()
    await expect(page.getByText(/1973年毕业/)).toBeVisible()
  }
})

test('returns public search results and date-filtered timeline data', async ({ request }) => {
  const results = await request.get('/api/search?locale=en&q=catalogue')
  expect(results.status()).toBe(200)
  expect(await results.json()).toMatchObject({
    docs: [{ type: 'publication', href: '/en/publications/exhibition-catalogue' }],
    totalDocs: 1,
  })
  const filteredComma = await request.get('/api/search?locale=en&q=early&in=exhibition,news')
  expect(filteredComma.status()).toBe(200)
  expect(await filteredComma.json()).toMatchObject({
    totalDocs: 2,
    docs: [
      { type: 'exhibition', href: '/en/exhibitions/early-experience-and-last-style' },
      { type: 'article', href: '/en/articles/early-experience-exhibition-note' },
    ],
  })
  const filteredRepeated = await request.get('/api/search?locale=en&q=early&in=exhibition&in=news')
  expect(filteredRepeated.status()).toBe(200)
  expect(await filteredRepeated.json()).toMatchObject({ totalDocs: 2 })
  const shanghaiRes = await request.get('/api/search?locale=en&q=Shanghai')
  expect(shanghaiRes.status()).toBe(200)
  const shanghaiJson = await shanghaiRes.json()
  expect(shanghaiJson.docs.some((doc: { type: string }) => doc.type === 'biography')).toBe(false)
  expect((await request.get('/api/search?q=a')).status()).toBe(400)
  expect((await request.get('/api/search?locale=en&q=catalogue&in=invalid')).status()).toBe(400)
  expect((await request.get('/api/search?locale=en&q=catalogue&in=work,biography')).status()).toBe(400)
  const timeline = await request.get(`/api/timeline?locale=${bilingual ? 'zh' : 'en'}&from=1990&to=1999`)
  expect(timeline.status()).toBe(200)
  expect(await timeline.json()).toMatchObject([{ year: 1993, entries: [{ type: 'biography' }] }])
})

test('shows search validation, empty results and localized public API errors', async ({ page, request }) => {
  await page.goto('/en/search?q=a')
  await expect(page.getByText('Enter between 2 and 80 characters.')).toBeVisible()
  await page.goto(`/${bilingual ? 'zh' : 'en'}/search?q=absent-archive-query`)
  await expect(page.getByText(bilingual ? '没有搜索结果。' : 'No results.')).toBeVisible()
  await page.goto('/en/timeline?types=none&brief=off')
  await expect(page.getByText('No entries match these filters.')).toBeVisible()
  await page.getByRole('link', { name: 'brief', exact: true }).click()
  await expect(page).not.toHaveURL(/brief=off/)
  await expect(page.getByText(/Shanghai artist/)).toBeVisible()

  for (const path of ['/api/search?locale=fr&q=catalogue', '/api/search?q=catalogue&page=0', '/api/search?q=' + 'a'.repeat(81)]) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(400)
    expect(await response.json()).toEqual({ error: 'Invalid search parameters' })
  }
  const timeline = await request.get('/api/timeline?locale=fr')
  expect(timeline.status()).toBe(400)
  expect(await timeline.json()).toEqual({ error: 'Invalid locale' })
})

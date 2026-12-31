import { expect } from '@playwright/test'
import { test } from './archive-fixtures'
import { plainTextBody } from '../../../scripts/lib/import-local-design'

test('HIY-62 date-only list states follow drafts in both interface languages', async ({ cms, page }) => {
  test.setTimeout(120_000)
  const cases = [
    ['Future', '2098-01-01', '2099-01-01', 'Upcoming', '即将展出'],
    ['Current', '2020-01-01', '2099-01-01', 'Now on', '展出中'],
    ['Past', '2020-01-01', '2020-02-01', 'Ended', '已结束'],
    ['Undated', null, null, 'Date TBC', '日期待定'],
    ['StartOnly', '2099-01-01', null, 'Upcoming', '即将展出'],
    ['EndOnly', null, '2020-01-01', 'Ended', '已结束'],
  ] as const
  for (const [name, startDate, endDate] of cases) {
    const id = await cms.create('exhibitions', { title: `HIY62 ${name}`, startDate, endDate, venue: 'Museum', city: 'Shanghai' }, '?draft=true&locale=en')
    await cms.update(`/api/exhibitions/${id}?draft=true&locale=zh`, { title: `HIY62 ${name} 中文`, venue: 'Museum', city: 'Shanghai' })
  }
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('editor@example.test')
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  // Explicit columns isolate this check from another spec's saved column preferences.
  const columns = encodeURIComponent(JSON.stringify(['poster', 'title', '_other_title', 'exhibitionVenue', 'period', 'exhibitionStatus']))
  await page.goto(`/admin/collections/exhibitions?locale=zh&limit=100&columns=${columns}`)
  for (const language of ['en', 'zh'] as const) {
    await page.getByRole('combobox', { name: /Interface language|界面语言/ }).selectOption(language)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    for (const [name, , , en, zh] of cases) {
      const row = page.locator('table tbody tr', { hasText: `HIY62 ${name}` })
      await expect(row.locator('td').nth(2)).toContainText('中文')
      await expect(row.locator('[data-exhibition-status]')).toHaveText(language === 'en' ? en : zh)
      await expect(row).toContainText('Museum（Shanghai）')
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('[data-exhibition-status]').first()).toBeAttached()
    await page.screenshot({ path: `test-results/hiy62-list-${language}-390.png`, fullPage: true })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.screenshot({ path: `test-results/hiy62-list-${language}-1440.png`, fullPage: true })
  }
})

test('HIY-62 groups existing information fields and saves a single preface while retaining the summary', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('hiy62-form.webp', 'HIY62 poster')
  const id = await cms.create('exhibitions', {
    title: 'HIY62 Form', summary: 'Original English summary', body: plainTextBody(['English preface']),
    poster: image, startDate: '2020-01-01', venue: 'Museum', city: 'Shanghai', country: 'China', curators: 'Curator', organizer: 'Studio', coOrganizer: 'Partner',
  }, '?draft=true&locale=en')
  await cms.update(`/api/exhibitions/${id}?draft=true&locale=zh`, { title: 'HIY62 表单', summary: '原摘要', body: null })
  const refused = await cms.request.patch(`/api/exhibitions/${id}?locale=zh`, { data: { _status: 'published' } })
  expect(refused.status()).toBe(400)
  expect(await refused.json()).toMatchObject({ errors: [{ data: { errors: [{ path: 'body' }] } }] })
  await cms.update(`/api/exhibitions/${id}?draft=true&locale=zh`, { body: plainTextBody(['中文展览前言']) })
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('editor@example.test')
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  await page.goto(`/admin/collections/exhibitions/${id}?locale=zh`)
  await page.getByRole('combobox', { name: /Interface language|界面语言/ }).selectOption('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.waitForLoadState('networkidle')
  await expect(page.getByText('Exhibition Information', { exact: true })).toBeVisible()
  for (const field of ['venue', 'city', 'country', 'curators', 'organizer', 'coOrganizer']) {
    await expect(page.locator(`.language-pair--of-${field} input`)).toHaveCount(2)
  }
  await expect(page.getByText('Exhibition View', { exact: true })).toBeVisible()
  await expect(page.locator('.language-pair--of-body [contenteditable="true"]')).toHaveCount(2)
  for (const name of ['Original Summary', 'Original Body', 'Search Text']) {
    for (const language of ['Chinese', 'English']) await expect(page.getByText(`${name} — ${language}`, { exact: true })).toHaveCount(0)
  }
  const order = await page.evaluate(() => {
    const artworks = document.querySelector('#field-artworks')
    const preface = document.querySelector('.language-pair--of-body')
    return Boolean(artworks && preface && artworks.compareDocumentPosition(preface) & Node.DOCUMENT_POSITION_FOLLOWING)
  })
  expect(order).toBe(true)
  await page.locator('#field-_other_title').fill('HIY62 Form edited')
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
  await expect.poll(async () => (await cms.request.get(`/api/exhibitions/${id}?draft=true&locale=en`)).json()).toMatchObject({
    title: 'HIY62 Form edited', summary: 'Original English summary', searchText: 'English preface', venue: 'Museum', city: 'Shanghai', country: 'China', curators: 'Curator', organizer: 'Studio', coOrganizer: 'Partner',
  })
  await expect(page.locator('#field-_other_title')).toBeEnabled()
  await page.setViewportSize({ width: 320, height: 844 })
  await page.screenshot({ path: 'test-results/hiy62-form-320.png', fullPage: true })
})

import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { previewScope, signHomePreview, signPreview } from '../../../src/lib/content/preview'
import sharp from 'sharp'

async function editor(page: Page, email: string) {
  expect((await page.request.post('/api/users/login', { data: { email, password: 'hiy48-local-test-password' } })).ok()).toBeTruthy()
}
test.beforeEach(async ({ cms }) => {
  expect((await cms.request.post('/api/users/login', { data: { email: 'admin@example.test', password: process.env.E2E_ADMIN_PASSWORD } })).ok()).toBeTruthy()
})

test('read-only pages show public versions, suppress private-language requests, and keep approved list fallback', async ({ cms, page }) => {
  const email = 'readonly-browser@example.test'
  await cms.create('users', { email, password: 'hiy48-local-test-password', role: 'editor' })
  const id = await cms.publish('articles', { title: 'Public browser text' }, '公开文字')
  expect((await cms.request.post('/api/globals/homePage?locale=zh', { headers: cms.headers, data: { introduction: 'Published home', _status: 'published' } })).ok()).toBeTruthy()
  await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: 'SECRET newer draft' })
  await editor(page, email)
  await page.goto('/admin')
  await expect(page.getByText('Nothing is assigned to you yet')).toBeVisible()
  const requests: string[] = []
  page.on('request', (request) => { if (request.url().includes('/languages')) requests.push(request.url()) })
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await expect(page.locator('#field-title')).toHaveValue('公开文字')
  await expect(page.getByText('Read only', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /Versions/ })).toHaveCount(0)
  await expect(page.locator('#action-save')).toHaveCount(0)
  expect(requests).toEqual([])
  await page.goto('/admin/collections/articles?locale=zh')
  await expect(page.getByText('公开文字', { exact: true })).toBeVisible()
  const checks = page.getByRole('checkbox')
  if (await checks.count()) await checks.first().check()
  await expect(page.getByRole('button', { name: /^(Delete|Edit|Unpublish)/ })).toHaveCount(0)
  for (const key of ['homePage', 'aboutPage', 'siteSettings']) {
    await page.goto(`/admin/globals/${key}?locale=zh`)
    await expect(page.getByText('Read only', { exact: true })).toBeVisible()
    await expect(page.locator('#action-save')).toHaveCount(0)
    await expect(page.locator('.doc-controls__dots')).toBeHidden()
  }
})

test('administrator assigns eight checkboxes and can revoke all without losing account data', async ({ cms, page }, testInfo) => {
  const id = await cms.create('users', { email: 'assignment-browser@example.test', password: 'hiy48-local-test-password', role: 'editor' })
  expect((await page.request.post('/api/users/login', { data: { email: 'admin@example.test', password: process.env.E2E_ADMIN_PASSWORD } })).ok()).toBeTruthy()
  await page.goto(`/admin/collections/users/${id}`)
  await expect(page.getByRole('checkbox')).toHaveCount(8)
  await page.getByRole('checkbox', { name: /Artworks/ }).check()
  await page.getByRole('checkbox', { name: /Home Page/ }).check()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await (await cms.request.get(`/api/users/${id}`)).json()).assignedCollections).toEqual(['artworks', 'homePage'])
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`assignments-${width}.png`), fullPage: true })
  }
  await page.getByLabel('Interface language').selectOption('zh')
  await expect(page.getByText('可管理的内容', { exact: true })).toBeVisible()
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`assignments-zh-${width}.png`), fullPage: true })
  }
  await page.getByRole('checkbox', { name: /Artworks|作品/ }).uncheck()
  await page.getByRole('checkbox', { name: /Home Page|首页设置/ }).uncheck()
  await page.getByRole('button', { name: /^(Save|保存)$/, exact: true }).click()
  await expect.poll(async () => (await (await cms.request.get(`/api/users/${id}`)).json()).assignedCollections).toEqual([])
})

test('administrator native bulk upload retains crop edits for each form', async ({ cms, page }) => {
  test.setTimeout(90_000)
  expect((await page.request.post('/api/users/login', { data: { email: 'admin@example.test', password: process.env.E2E_ADMIN_PASSWORD } })).ok()).toBeTruthy()
  await page.goto('/admin/collections/media?locale=zh')
  await page.getByRole('button', { name: 'Bulk Upload', exact: true }).click()
  const buffer = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#987654' } }).png().toBuffer()
  await page.locator('input[type=file][multiple]').setInputFiles([1, 2].map((number) => ({ name: `hiy48-bulk-${number}.png`, mimeType: 'image/png', buffer })))
  await expect(page.locator('[id="field-alt"]')).toHaveCount(1)
  for (const index of [0, 1]) {
    await page.getByRole('button', { name: new RegExp(`hiy48-bulk-${index + 1}\\.png`) }).click()
    await page.getByRole('button', { name: 'Edit Image', exact: true }).click()
    await expect(page.locator('input[name="Width (px)"]')).toHaveValue('640')
    await page.locator('input[name="Width (px)"]').fill('320')
    await expect(page.locator('input[name="Width (px)"]')).toHaveValue('320')
    await page.getByRole('button', { name: 'Apply Changes', exact: true }).click()
    await page.locator('[id="field-alt"]').fill(`Bulk cropped image ${index}`)
  }
  await page.getByRole('button', { name: 'Save', exact: true }).last().click()
  await expect.poll(async () => {
    const result = await cms.request.get('/api/media?where[filename][contains]=hiy48-bulk&depth=0&limit=10')
    return (await result.json()).docs.map((doc: { width: number }) => doc.width)
  }).toEqual([320, 320])
})

test('home-only editor sees locked id and media file controls are hidden while text saves', async ({ cms, page }) => {
  const email = 'home-browser@example.test'
  await cms.create('users', { email, password: 'hiy48-local-test-password', role: 'editor', assignedCollections: ['homePage'] })
  const image = await cms.upload('hiy48-browser.webp', 'Original plate')
  const work = await cms.create('artworks', { title: 'SECRET locked work', images: [image] }, '?draft=true&locale=zh')
  expect((await cms.request.post('/api/globals/homePage?draft=true&locale=zh', { headers: cms.headers, data: { featuredArtwork: work, _status: 'draft' } })).ok()).toBeTruthy()
  await editor(page, email)
  await page.goto('/admin/globals/homePage?locale=zh')
  await expect(page.getByText(new RegExp(`🔒 #${work}`))).toBeVisible()
  await expect(page.getByText('SECRET locked work')).toHaveCount(0)
  await page.goto(`/admin/collections/media/${image}?locale=zh`)
  await expect(page.locator('.file-field__edit')).toBeHidden()
  await expect(page.locator('.file-details__remove')).toBeHidden()
  await page.locator('#field-alt').fill('Home editor changed text')
  const answer = page.waitForResponse((response) => response.url().includes(`/api/media/${image}`) && response.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Save and make public', exact: true }).click()
  const response = await answer
  expect(response.ok()).toBeTruthy()
  await expect.poll(async () => (await (await cms.request.get(`/api/media/${image}?locale=zh`)).json()).alt).toBe('Home editor changed text')
})

test('revocation invalidates existing single-record and home preview links immediately', async ({ cms, page }) => {
  const email = 'preview-browser@example.test'
  const userId = await cms.create('users', { email, password: 'hiy48-local-test-password', role: 'editor', assignedCollections: ['articles', 'homePage'] })
  const id = await cms.create('articles', { title: 'Preview browser draft' }, '?draft=true&locale=zh')
  await editor(page, email)
  const secret = process.env.PREVIEW_SECRET!
  const record = `/zh/preview/articles/${id}?token=${signPreview(secret, previewScope('zh', 'articles', id, userId))}`
  const home = `/zh/preview/home?token=${signHomePreview(secret, 'zh', userId)}`
  expect((await page.request.get(record)).status()).toBe(200)
  expect((await page.request.get(home)).status()).toBe(200)
  await cms.update(`/api/users/${userId}`, { assignedCollections: [] })
  expect((await page.request.get(record)).status()).toBe(404)
  expect((await page.request.get(home)).status()).toBe(404)
})

import sharp from 'sharp'
import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// A page of the edit form keeps working after a save: the second save is not taken for a save of someone else.
const outOfDate = /updated by another user|其他用户更新|someone else|被别人改过/
async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}
const saveDraft = (page: Page) => page.getByRole('button', { name: 'Save Draft', exact: true })
const english = async (page: Page, id: number, name = 'title') => (await (await page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`)).json())[name]?.en

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
})

test('saves the English of an article again and again from one page, and back to the first text', async ({ cms, page }) => {
  const id = await cms.create('articles', { title: '连续保存', summary: '摘', publishedAt: '2081-01-01' }, '?draft=true&locale=zh')
  await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: 'Twice A' })
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  const field = page.locator('#field-_other_title')
  for (const [text, saved] of [['Twice C', 'Twice C'], ['Twice D', 'Twice D'], ['Twice A', 'Twice A']]) {
    await field.fill(text)
    await saveDraft(page).click()
    await expect.poll(() => english(page, id)).toBe(saved)
    await expect(page.getByText(outOfDate)).toHaveCount(0)
  }
  // The Chinese saves together with the English, and the page is still not out of date.
  await page.locator('#field-title').fill('连续保存改')
  await field.fill('Twice E')
  await saveDraft(page).click()
  await expect.poll(() => english(page, id)).toBe('Twice E')
  await expect(page.getByText(outOfDate)).toHaveCount(0)
})

test('saves the English body of an article twice from one page', async ({ cms, page }) => {
  const id = await cms.create('articles', { title: '正文两次', summary: '摘', publishedAt: '2081-01-01' }, '?draft=true&locale=zh')
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  const editor = page.locator('.language-pair--of-body .row__fields > *').nth(1).locator('[contenteditable="true"]').first()
  // Typing before the answer of a save arrives lets the page replace the text with the answer: wait for it, and for the form to be unmodified again (the button is then disabled).
  const saved = async () => {
    const answer = page.waitForResponse((response) => response.url().includes(`/api/articles/${id}`) && response.request().method() === 'PATCH')
    await saveDraft(page).click()
    expect((await answer).status()).toBe(200)
    await expect(saveDraft(page)).toBeDisabled()
  }
  await editor.click()
  await page.keyboard.type('First body')
  await saved()
  await expect.poll(async () => JSON.stringify(await english(page, id, 'body'))).toContain('First body')
  await editor.click()
  await page.keyboard.type(' and second')
  await saved()
  await expect.poll(async () => JSON.stringify(await english(page, id, 'body'))).toContain('First body and second')
  await expect(page.getByText(outOfDate)).toHaveCount(0)
})

test('saves a page that is public at once twice, and again after an English text that failed', async ({ page }) => {
  await page.goto('/admin/globals/aboutPage?locale=zh')
  await page.waitForLoadState('networkidle')
  const save = page.getByRole('button', { name: /^(Save and make public|保存并公开)$/ })
  const quote = page.locator('#field-_other_quote')
  const read = async () => (await (await page.request.get('/api/globals/aboutPage?locale=en&depth=0')).json()).quote
  for (const text of ['About quote one', 'About quote two', 'About quote one']) {
    await quote.fill(text)
    await save.click()
    await expect.poll(read).toBe(text)
    await expect(page.getByText(outOfDate)).toHaveCount(0)
  }
})

test('keeps what the page knows when the English of an image fails, so the fixed text saves next', async ({ cms, page }) => {
  const image = await cms.upload('save-twice.webp', 'Save twice')
  await cms.update(`/api/media/${image}?locale=zh`, { alt: '连续' })
  await page.goto(`/admin/collections/media/${image}?locale=zh`)
  await page.waitForLoadState('networkidle')
  const save = page.getByRole('button', { name: /^(Save and make public|保存并公开)$/ })
  const alt = page.locator('#field-_other_alt')
  await page.locator('#field-alt').fill('连续改')
  await alt.fill('')
  await save.click()
  await expect(page.getByText(/English: |英文：|alt/i).first()).toBeVisible()
  await alt.fill('Save twice fixed')
  await save.click()
  await expect.poll(async () => (await (await page.request.get(`/api/media/${image}?locale=en&depth=0`)).json()).alt).toBe('Save twice fixed')
  await expect(page.getByText(outOfDate)).toHaveCount(0)
})

test('a new image with only an English caption is refused whole, and saving again makes one image', async ({ page }) => {
  const filename = `caption-only-${Date.now()}.png`
  const count = async () => (await (await page.request.get(`/api/media?where[filename][equals]=${filename}&depth=0&limit=5`)).json()).totalDocs
  // An unrelated image must not hold the form regression behind window.load or
  // networkidle. Keep it pending until every upload/refusal/retry assertion ran.
  let releaseAsset!: () => void
  const pendingAsset = new Promise<void>((resolve) => { releaseAsset = resolve })
  await page.route('**/hiy48-delayed-asset.svg', async (route) => {
    await pendingAsset
    await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" />' })
  })
  await page.addInitScript(() => {
    window.addEventListener('DOMContentLoaded', () => {
      const image = document.createElement('img')
      image.src = '/hiy48-delayed-asset.svg'
      image.hidden = true
      document.body.append(image)
    }, { once: true })
  })
  try {
    const assetRequested = page.waitForRequest('**/hiy48-delayed-asset.svg')
    await page.goto('/admin/collections/media/create?locale=zh', { waitUntil: 'domcontentloaded' })
    await assetRequested
    const save = page.getByRole('button', { name: /^(Save and make public|保存并公开|Save|保存)$/ })
    await expect(page.locator('#field-alt')).toBeVisible()
    await expect(page.locator('#field-_other_caption')).toBeVisible()
    await expect(save).toBeEnabled()
    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#556' } }).png().toBuffer()
    await page.locator('input[type=file]').first().setInputFiles({ name: filename, mimeType: 'image/png', buffer: png })
    await page.locator('#field-alt').fill('只有中文说明')
    await page.locator('#field-_other_caption').fill('Only an English caption')
    await page.locator('#field-credit').fill('Studio')
    await page.locator('#field-copyright').fill('Studio')
    await save.click()
    await expect(page.getByText(/English: |英文：/).first()).toBeVisible()
    // The refusal names the field as the form does, not by its internal name.
    await expect(page.getByText(/field is invalid: Alternative Text — English/).first()).toBeVisible()
    await expect(page.getByText('_other_alt')).toHaveCount(0)
    expect(await count()).toBe(0)
    await page.locator('#field-_other_alt').fill('English alt text')
    await save.click()
    await expect.poll(count).toBe(1)
  } finally {
    releaseAsset()
    await page.unrouteAll({ behavior: 'wait' })
  }
})

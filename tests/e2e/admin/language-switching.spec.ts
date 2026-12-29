import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// Until the page has switched to the Chinese form, the English form must not be usable: whatever is typed
// there would be saved as if it were Chinese. A slow Chinese page request keeps the window open for seconds.
const DELAY_MS = 3000

const slow = /locale=zh/
async function delayChinese(page: Page) {
  await page.route(slow, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS))
    await route.continue()
  })
}

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}

test('a quote opened in English cannot be filled or published before the Chinese form has loaded', async ({ cms, page, request }) => {
  const id = await cms.create('quotes', { text: 'Public English', _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '公开中文', _status: 'published' })
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await delayChinese(page)
  await page.goto(`/admin/collections/quotes/${id}?locale=en`)
  const field = page.locator('#field-text')
  // At the very start the form is there but hidden, and an attempt to fill it does not go through.
  await expect(page).toHaveURL(/locale=en/)
  await expect(field).toBeHidden()
  await field.fill('EARLY WRONG', { timeout: 500 }).catch(() => undefined)
  await expect(page).toHaveURL(/locale=en/)
  await page.waitForURL(/locale=zh/)
  await expect(field).toBeVisible()
  await page.unroute(slow)
  await expect(field).not.toHaveValue('EARLY WRONG')
  // Once usable, the form is filled and published in the ordinary way.
  await field.fill('正确的中文')
  await page.locator('#field-_other_text').fill('Correct English')
  await page.locator('#action-save-popup .popup-button, #action-save-popup button').first().click()
  await page.locator('#publish-zh').click()
  await expect.poll(async () => (await (await request.get(`/api/quotes/${id}?locale=zh&depth=0`)).json()).text).toBe('正确的中文')
  await page.locator('#action-save-popup .popup-button, #action-save-popup button').first().click()
  await page.locator('#publish-en').click()
  await expect.poll(async () => (await (await request.get(`/api/quotes/${id}?locale=en&depth=0`)).json()).text).toBe('Correct English')
  expect((await (await request.get(`/api/quotes/${id}?locale=zh&depth=0`)).json()).text).toBe('正确的中文')
})

const pages: { name: string; path: (id: number) => string }[] = [
  { name: 'home page', path: () => '/admin/globals/homePage?locale=en' },
  { name: 'about page', path: () => '/admin/globals/aboutPage?locale=en' },
  { name: 'article', path: (id) => `/admin/collections/articles/${id}?locale=en` },
]

for (const { name, path } of pages) {
  test(`the ${name} form is hidden while the page is in English and shown once it is Chinese`, async ({ cms, page }) => {
    const id = await cms.create('articles', { title: `Switching ${name}`, summary: 'Excerpt', type: 'literature' }, '?draft=true&locale=en')
    await signIn(page)
    await delayChinese(page)
    await page.goto(path(id))
    const form = page.locator('form.document-fields, form').filter({ has: page.locator('.doc-controls') }).first()
    await expect(page).toHaveURL(/locale=en/)
    await expect(form).toBeHidden()
    await page.waitForURL(/locale=zh/)
    await expect(form).toBeVisible()
  })
}

test('React Select inputs cannot receive focus during the switch and recover afterwards', async ({ cms, page }) => {
  const id = await cms.create('articles', { title: 'Selector recovery', summary: 'Excerpt', type: 'literature' }, '?draft=true&locale=en')
  await signIn(page)
  await delayChinese(page)
  await page.goto(`/admin/collections/articles/${id}?locale=en`)
  const selector = page.locator('#field-type .rs__input')
  await expect(page).toHaveURL(/locale=en/)
  await expect(selector).toBeHidden()
  await selector.evaluate((input) => (input as HTMLInputElement).focus())
  expect(await selector.evaluate((input) => document.activeElement === input)).toBe(false)
  await page.keyboard.press('Tab')
  expect(await page.locator('form:has([data-language-switching]) :focus').count()).toBe(0)
  await page.waitForURL(/locale=zh/)
  await expect(selector).toBeVisible()
  await selector.focus()
  await expect(selector).toBeFocused()
  await selector.press('ArrowDown')
  await expect(page.locator('#field-type .rs__menu')).toBeVisible()
  await selector.press('Escape')
})

test('Ctrl and Cmd save create no empty draft before the switch, and ordinary shortcut save recovers', async ({ page }) => {
  await signIn(page)
  await delayChinese(page)
  const writes: string[] = []
  page.on('request', (request) => {
    if (['POST', 'PATCH'].includes(request.method()) && /\/api\/articles(?:\/\d+)?(?:\?|$)/.test(request.url())) writes.push(request.url())
  })
  await page.goto('/admin/collections/articles/create?locale=en')
  await expect(page.locator('#field-title')).toBeHidden()
  await page.keyboard.press('Control+s')
  await page.keyboard.press('Meta+s')
  await page.waitForURL(/locale=zh/)
  expect(writes).toEqual([])
  await page.unroute(slow)
  await page.locator('#field-title').fill('快捷保存中文')
  await page.locator('#field-_other_title').fill('Shortcut English')
  const response = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/articles')
  await page.keyboard.press('ControlOrMeta+s')
  expect((await response).ok()).toBe(true)
  await page.waitForURL(/\/articles\/\d+/)
  await page.reload()
  await expect(page.locator('#field-title')).toHaveValue('快捷保存中文')
  await expect(page.locator('#field-_other_title')).toHaveValue('Shortcut English')
})

import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// Lists show the Chinese text in the Chinese column and the English text in the English column, whatever
// content language the admin was last in: the page has no language to switch, and Chinese is the one it is read in.
async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}
const cell = (page: Page, row: string, column: RegExp) => page.locator('table tbody tr', { hasText: row })
  .locator('td').nth(0).page().locator('table thead th').allInnerTexts().then(async (heads) => {
    const index = heads.findIndex((head) => column.test(head))
    return page.locator('table tbody tr', { hasText: row }).first().locator('td').nth(index).innerText()
  })

async function article(cms: { create: (c: string, d: Record<string, unknown>, q?: string) => Promise<number>; update: (p: string, d: Record<string, unknown>) => Promise<void> }, zh: string, en: string) {
  const id = await cms.create('articles', { title: zh, summary: '摘', publishedAt: '2081-01-01' }, '?draft=true&locale=zh')
  await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: en })
  return id
}

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
})

test('a list opened in English still holds the Chinese title in the Chinese column', async ({ cms, page }) => {
  await article(cms, '列表中文标题', 'List English Title')
  for (const query of ['', '?locale=en', '?locale=zh']) {
    await page.goto(`/admin/collections/articles${query}`)
    await expect(page).toHaveURL(/locale=zh/)
    await expect.poll(() => cell(page, 'List English Title', /Title — Chinese|标题 — 中文/)).toBe('列表中文标题')
    expect(await cell(page, '列表中文标题', /Title — English|标题 — 英文/)).toBe('List English Title')
  }
})

test('keeps the filters and the page of the list when it moves to Chinese', async ({ cms, page }) => {
  await article(cms, '过滤中文标题', 'Filter English Title')
  await page.goto('/admin/collections/articles?locale=en&limit=5&page=1&search=Filter')
  await expect(page).toHaveURL(/locale=zh/)
  await expect(page).toHaveURL(/search=Filter/)
  await expect(page).toHaveURL(/limit=5/)
})

test('lists the Chinese text in the list an image field opens to choose a picture', async ({ cms, page }) => {
  const image = await cms.upload('list-language-plate.webp', 'List language plate')
  await cms.update(`/api/media/${image}?locale=zh`, { alt: '选图中文说明' })
  await page.goto('/admin/collections/artworks/create?locale=en')
  await expect(page).toHaveURL(/locale=zh/)
  await page.locator('#field-images').getByRole('button', { name: /Choose from existing|从现有|选择/ }).first().click()
  const drawer = page.locator('.list-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('table tbody tr', { hasText: 'list-language-plate' }).first()).toBeVisible()
  const heads = await drawer.locator('table thead th').allInnerTexts()
  const index = heads.findIndex((head) => /Alt|替代/.test(head) && /Chinese|中文/.test(head))
  expect(index, heads.join(' | ')).toBeGreaterThan(-1)
  await expect(drawer.locator('table tbody tr', { hasText: 'list-language-plate' }).first().locator('td').nth(index)).toHaveText('选图中文说明')
})

// The bulk edit offers each title in both languages. Each must be written into the language of its own column.
test.describe('a bulk edit of a title', () => {
  const edit = async (page: Page, row: string, field: RegExp, value: string, query = '') => {
    await page.goto(`/admin/collections/articles${query}`)
    await expect(page).toHaveURL(/locale=zh/)
    await page.locator('table tbody tr', { hasText: row }).locator('input[type=checkbox]').first().check()
    await page.locator('.list-selection').getByRole('button', { name: /^(Edit|编辑)$/ }).click()
    const drawer = page.locator('.drawer__content, [role=dialog]').filter({ hasText: /Select fields to edit|选择要编辑的字段/ }).first()
    await drawer.locator('.field-select').click()
    await drawer.getByRole('option', { name: field }).click()
    await drawer.locator('input[id^="field-"]').first().fill(value)
    await drawer.getByRole('button', { name: /^(Save Draft|保存草稿)$/ }).click()
    await expect(page.getByText(/Updated 1 Article|已更新 1/).first()).toBeVisible()
  }
  const read = async (page: Page, id: number) => (await (await page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`)).json()).title as { zh: string; en: string }

  for (const [index, query] of ['?locale=zh', '?locale=en', ''].entries()) {
    test(`writes the Chinese column into Chinese and the English column into English, from a list opened as "${query || 'default'}"`, async ({ cms, page }) => {
      const id = await article(cms, `批量${index}中文`, `Bulk ${index} English`)
      await edit(page, `Bulk ${index} English`, /^(Title — Chinese|标题 — 中文)$/, '批量改后的中文', query)
      expect(await read(page, id)).toEqual({ zh: '批量改后的中文', en: `Bulk ${index} English` })
      await edit(page, `Bulk ${index} English`, /^(Title — English|标题 — 英文)$/, 'Bulk Changed English', query)
      expect(await read(page, id)).toEqual({ zh: '批量改后的中文', en: 'Bulk Changed English' })
    })
  }
})

// A list opened in a window, to choose a picture or a work, must not move the page behind it: the text typed
// there and not saved would be lost.
test.describe('a choosing window opened above an edit page with unsaved text', () => {
  const fillBoth = async (page: Page, zh: string, en: string) => {
    await page.locator('#field-title').fill(zh)
    await page.locator('#field-_other_title').fill(en)
  }
  const opened = async (page: Page, field: string) => {
    await page.locator(field).getByRole('button', { name: /Choose from existing|从现有|选择/ }).first().click()
    const drawer = page.locator('.list-drawer')
    await expect(drawer).toBeVisible()
    await expect(drawer.locator('table tbody tr').first()).toBeVisible()
    return drawer
  }

  test('keeps the text of an article that was opened from the list', async ({ cms, page }) => {
    await cms.upload('drawer-keep-a.webp', 'Drawer keep')
    const id = await article(cms, '抽屉文章', 'Drawer Article')
    await page.goto('/admin/collections/articles')
    await page.locator('table tbody tr', { hasText: 'Drawer Article' }).locator('a').first().click()
    await expect(page).toHaveURL(new RegExp(`/articles/${id}`))
    await fillBoth(page, '没保存的中文', 'Unsaved English')
    const drawer = await opened(page, '#field-image')
    await drawer.locator('table tbody tr', { hasText: 'drawer-keep-a' }).first().click()
    await expect(page.locator('#field-title')).toHaveValue('没保存的中文')
    await expect(page.locator('#field-_other_title')).toHaveValue('Unsaved English')
    await expect(page).not.toHaveURL(/locale=zh/)
  })

  test('keeps the text of a new work', async ({ cms, page }) => {
    await cms.upload('drawer-keep-b.webp', 'Drawer keep b')
    await page.goto('/admin/collections/artworks/create')
    await expect(page.locator('#field-title')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await fillBoth(page, '新作品中文', 'New Work English')
    const drawer = await opened(page, '#field-images')
    await drawer.locator('table tbody tr', { hasText: 'drawer-keep-b' }).first().click()
    await expect(page.locator('#field-title')).toHaveValue('新作品中文')
    await expect(page.locator('#field-_other_title')).toHaveValue('New Work English')
  })

  test('keeps the introduction typed on the home page while a work is chosen', async ({ cms, page }) => {
    await cms.publish('artworks', { title: 'Home Choice', dateValue: '1999', datePrecision: 'year', images: [await cms.upload('drawer-keep-c.webp', 'c')] }, '首页选择')
    await page.goto('/admin/globals/homePage')
    await expect(page.locator('#field-introduction')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.locator('#field-introduction').fill('没保存的首页简介')
    await page.locator('#field-_other_introduction').fill('Unsaved home introduction')
    const choose = page.locator('#field-featuredArtwork')
    await choose.click()
    await page.waitForTimeout(500)
    await expect(page.locator('#field-introduction')).toHaveValue('没保存的首页简介')
    await expect(page.locator('#field-_other_introduction')).toHaveValue('Unsaved home introduction')
  })
})

test('a search in the list finds a record by its English title as well as its Chinese one', async ({ cms, page }) => {
  await article(cms, '搜索用中文标题', 'Findable English Title')
  for (const term of ['Findable English', '搜索用中文']) {
    await page.goto(`/admin/collections/articles?search=${encodeURIComponent(term)}`)
    await expect(page.locator('table tbody tr', { hasText: '搜索用中文标题' })).toHaveCount(1)
  }
})

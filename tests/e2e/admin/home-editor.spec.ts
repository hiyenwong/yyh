import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

async function signIn(page: Page) {
  await signInPageWithMfaSession(page, 'editor')
}

test('edits, previews and publishes the home page', async ({ cms, page, browser, baseURL }) => {
  page.setDefaultTimeout(8_000)
  const image = await cms.upload('home-editor.webp', 'Home editor plate')
  const genre = await cms.create('taxonomyTerms', { kind: 'genre', slug: 'figure', name: 'Figure' }, '?locale=en')
  const works: number[] = []
  for (const n of [1, 2, 3, 4, 5]) {
    works.push(await cms.publish('artworks', { title: `Home figure ${n}`, images: [image], genre: [genre], dateValue: `198${n}`, datePrecision: 'year' }, `首页人物${n}`))
  }
  const quote = await cms.create('quotes', { text: '只有中文的金句', _status: 'published' }, '?locale=zh')
  // The panel follows the public home page: in each language, the first selected published quote that has text in it.
  const withdrawn = await cms.create('quotes', { text: '已撤回的语录', _status: 'published' }, '?locale=zh')
  const chineseOnly = await cms.create('quotes', { text: '来自简介页的语录', _status: 'published' }, '?locale=zh')
  const english = await cms.create('quotes', { text: 'A quote chosen on the About page', _status: 'published' }, '?locale=en')
  const about = await cms.request.post('/api/globals/aboutPage?locale=zh', { headers: cms.headers, data: { quote: '停用栏位里的旧语录', quotes: [withdrawn, chineseOnly, english] } })
  expect(about.ok(), await about.text()).toBeTruthy()
  await cms.update(`/api/quotes/${withdrawn}?locale=zh`, { _status: 'draft' })
  const start = await cms.request.post('/api/globals/homePage?locale=en', { headers: cms.headers, data: {
    introduction: 'English stays as it was', featuredArtwork: works[0], figureWorks: works.slice(0, 2), otherWorks: [], featuredExhibitions: [], quotes: [quote], studioLogo: image, _status: 'published',
  } })
  expect(start.ok(), await start.text()).toBeTruthy()

  await signIn(page)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto('/admin/globals/homePage?locale=zh')
  await page.getByLabel(/界面语言|Interface language/).selectOption('zh')
  await expect(page.locator('blockquote[lang="zh"]')).toHaveText('来自简介页的语录')
  await expect(page.locator('blockquote[lang="en"]')).toHaveText('A quote chosen on the About page')
  const preview = page.frameLocator('#live-preview-iframe')
  await expect(preview.getByText('草稿预览 · 保存草稿后更新')).toBeVisible()
  await expect(preview.getByRole('link', { name: /首页人物2/ }).first()).toBeVisible()
  await expect(preview.getByText('来自简介页的语录').first()).toBeVisible()
  // Other specs save the About page in this database, and it refuses to save while a withdrawn quote is selected.
  const restored = await cms.request.post('/api/globals/aboutPage?locale=zh', { headers: cms.headers, data: { quotes: [chineseOnly, english] } })
  expect(restored.ok(), await restored.text()).toBeTruthy()

  await page.getByRole('button', { name: '作品', exact: true }).click()
  await expect(page.getByText('已选 2 / 4')).toBeVisible()
  await expect(page.getByText('中文首页显示 2 项 · 英文首页显示 2 项')).toBeVisible()
  await expect(preview.locator('[data-home-section="works"]')).toBeInViewport()
  // The narrow preview column still shows the desktop layout, scaled down.
  await expect(page.locator('.live-preview-toolbar')).toBeInViewport()
  const pageWidth = () => preview.locator('html').evaluate(() => window.innerWidth)
  await expect.poll(pageWidth).toBeGreaterThanOrEqual(1440)
  const column = await page.locator('.live-preview-window').boundingBox()
  const frame = await page.locator('#live-preview-iframe').boundingBox()
  expect(frame?.width).toBeLessThanOrEqual((column?.width ?? 0) + 1)
  await page.screenshot({ path: 'test-results/home-editor-works.png' })
  await page.locator('.live-preview-toolbar-controls__breakpoint button').first().click()
  await page.getByRole('button', { name: '手机 / Mobile' }).click()
  await expect.poll(pageWidth).toBeLessThanOrEqual(390)
  await page.screenshot({ path: 'test-results/home-editor-mobile.png' })
  // Links in the preview must not navigate away from the draft.
  await preview.getByRole('link', { name: /首页人物2/ }).first().click()
  await expect(preview.getByText('草稿预览 · 保存草稿后更新')).toBeVisible()

  await page.getByRole('button', { name: '文献', exact: true }).click()
  await expect(page.getByText('中文首页显示 1 项 · 英文首页显示 0 项')).toBeVisible()
  await expect(page.getByText('缺英文')).toBeVisible()
  await page.getByRole('button', { name: '首屏', exact: true }).click()
  await page.locator('#field-introduction').fill('只在草稿中的简介')
  await page.getByRole('button', { name: '保存草稿' }).click()
  await expect(preview.getByText('只在草稿中的简介').first()).toBeVisible()
  await page.screenshot({ path: 'test-results/home-editor-opening.png' })

  const visitor = await browser.newPage({ baseURL })
  await visitor.goto('/zh')
  await expect(visitor.getByText('只在草稿中的简介')).toHaveCount(0)
  await page.locator('#action-save').click()
  await expect.poll(async () => (await (await visitor.request.get('/zh')).text()).includes('只在草稿中的简介')).toBe(true)
  const saved = await (await cms.request.get('/api/globals/homePage?locale=all&depth=0')).json()
  expect(saved.introduction).toMatchObject({ en: 'English stays as it was', zh: '只在草稿中的简介' })
  await visitor.goto('/zh')
  await expect(visitor.getByText('草稿预览')).toHaveCount(0)
  await visitor.close()

  await page.locator('.doc-controls__popup button').first().click()
  await expect(page.locator('#action-unpublish')).toHaveCount(0)
})

test('explains a full or unavailable selection and refuses to unpublish', async ({ cms, page }) => {
  await signIn(page)
  const { docs } = await (await cms.request.get('/api/artworks?where[title][like]=Home figure&locale=en&limit=5')).json()
  const ids: number[] = docs.map(({ id }: { id: number }) => id)
  const headers = { ...cms.headers, 'Accept-Language': 'zh' }
  const full = await cms.request.post('/api/globals/homePage?draft=true', { headers, data: { figureWorks: ids } })
  expect(full.status()).toBe(400)
  expect(await full.text()).toContain('最多显示 4 项，现在选了 5 项，请移除 1 项')
  const unpublish = await cms.request.post('/api/globals/homePage', { headers, data: { _status: 'draft' } })
  expect(unpublish.status()).toBe(400)
  expect(await unpublish.text()).toContain('首页不能撤回')
  expect((await page.request.get('/zh')).ok()).toBeTruthy()
})

test('keeps the home preview private to the signed-in editor', async ({ page }) => {
  await signIn(page)
  expect((await page.goto('/zh/preview/home?token=invalid'))?.status()).toBe(404)
  await page.goto('/admin/globals/homePage?locale=zh')
  const address = await page.locator('#live-preview-iframe').getAttribute('src')
  const response = await page.goto(address ?? '')
  expect(response?.status()).toBe(200)
  expect(response?.headers()['cache-control']).toContain('no-store')
  await page.context().clearCookies()
  expect((await page.goto(address ?? ''))?.status()).toBe(404)
})

test('restores an earlier version as a draft and leaves the public page alone', async ({ cms, page, request }) => {
  const save = async (introduction: string, draft: boolean) => {
    const response = await cms.request.post(`/api/globals/homePage?locale=zh&draft=${draft}`, {
      headers: cms.headers, data: { introduction, figureWorks: [], _status: draft ? 'draft' : 'published' },
    })
    expect(response.ok(), await response.text()).toBeTruthy()
  }
  await save('第一版简介', false)
  await save('没有发布的简介', true)
  await save('现在公开的简介', false)
  const { docs } = await (await cms.request.get('/api/globals/homePage/versions?locale=zh&limit=10')).json()
  const versionOf = (text: string): number => docs.find((entry: { version: { introduction?: string } }) => entry.version.introduction === text).id
  expect((await request.post(`/api/globals/homePage/versions/${versionOf('第一版简介')}`)).status()).toBe(403)

  await signIn(page)
  for (const text of ['没有发布的简介', '第一版简介']) {
    await page.goto(`/admin/globals/homePage/versions/${versionOf(text)}?locale=zh`)
    await page.locator('.restore-version__restore-as-draft-button, .restore-version button').first().click()
    await page.locator('#confirm-action').click()
    await expect(page.getByText(/已恢复为草稿|Restored as a draft/)).toBeVisible()
    const visible = await (await request.get('/zh')).text()
    expect(visible).toContain('现在公开的简介')
    expect(visible).not.toContain(text)
    const draft = await (await cms.request.get('/api/globals/homePage?locale=zh&draft=true')).json()
    expect(draft).toMatchObject({ introduction: text, _status: 'draft' })
  }
  await page.goto('/admin/globals/homePage?locale=zh')
  await page.locator('#action-save').click()
  await expect.poll(async () => (await (await request.get('/zh')).text()).includes('第一版简介')).toBe(true)
})

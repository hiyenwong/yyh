import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', {
    data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD },
  })
  expect(login.ok()).toBeTruthy()
}

test('publishes a work in Chinese, then adds and publishes the English', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  await cms.upload('language-plate.webp', 'Language plate')
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/admin/collections/artworks/create?locale=zh')
  await page.getByLabel(/界面语言|Interface language/).selectOption('zh')
  const title = page.locator('#field-title')
  const publish = page.locator('#action-save')
  const dialog = page.getByRole('dialog')
  await expect(publish).toHaveText('发布中文')
  await page.waitForLoadState('networkidle')
  await title.fill('双语验收作品')
  await page.getByRole('button', { name: '保存草稿' }).click()
  await expect(page).toHaveURL(/\/artworks\/\d+/)
  const id = Number(/artworks\/(\d+)/.exec(page.url())?.[1])
  await expect(page.getByText('未发布，缺主图')).toBeVisible()
  await expect(page.getByText('未发布，缺标题、主图')).toBeVisible()

  // Publishing without the image is refused.
  await expect(publish).toHaveText('发布中文')
  await publish.click()
  await expect(dialog).toContainText('只发布中文页面，英文仍不公开。')
  await dialog.getByRole('button', { name: '发布中文' }).click()
  await expect(page.getByText('发布前请添加主图。').first()).toBeVisible()
  const image = await cms.upload('language-plate-2.webp', 'Language plate two')
  await cms.update(`/api/artworks/${id}?locale=zh&draft=true`, { images: [image], dateValue: '1985', datePrecision: 'year' })
  await page.reload()
  await publish.click()
  await dialog.getByRole('button', { name: '发布中文' }).click()
  await expect(page.locator('li', { hasText: '中文' }).filter({ hasText: '已发布' }).first()).toBeVisible()
  const { slug } = await (await cms.request.get(`/api/artworks/${id}`)).json()
  expect((await request.get(`/zh/works/${slug}`)).status()).toBe(200)
  expect((await request.get(`/en/works/${slug}`)).status()).toBe(404)

  await page.goto(`/admin/collections/artworks/${id}?locale=en`)
  await expect(title).toHaveValue('')
  await title.fill('Bilingual acceptance')
  await page.locator('#field-summary').fill('An English summary')
  await page.locator('#field-catalogueNumber').fill('YYH-77')
  await expect(publish).toHaveText('发布英文')
  await publish.click()
  await expect(dialog).toContainText('只发布英文文字，已公开的中文文字保持不变。')
  await expect(dialog.getByRole('listitem')).toHaveText(['作品编号'])
  await page.screenshot({ path: 'test-results/languages-publish.png' })
  await dialog.getByRole('button', { name: '发布英文' }).click()
  await expect.poll(async () => (await request.get(`/en/works/${slug}`)).status()).toBe(200)
  const chinesePage = await (await request.get(`/zh/works/${slug}`)).text()
  expect(chinesePage).toContain('双语验收作品')
  expect(chinesePage).toContain('hrefLang="en"')

  // A change to the original asks for the translation to be checked.
  await page.goto(`/admin/collections/artworks/${id}?locale=zh`)
  await title.fill('双语验收作品（修订）')
  await publish.click()
  await dialog.getByRole('button', { name: '发布中文' }).click()
  await expect(page.getByText('英文待复核：原文已修改。')).toBeVisible()
  // The English summary must not appear in the empty Chinese field after publishing.
  await expect(page.locator('#field-summary')).toHaveValue('')
  await page.screenshot({ path: 'test-results/languages-review.png' })
  await page.getByRole('button', { name: '译文仍有效' }).click()
  await expect(page.getByText('英文待复核：原文已修改。')).toHaveCount(0)
  expect(await (await request.get(`/en/works/${slug}`)).text()).toContain('Bilingual acceptance')

  // Takes down the English page only.
  await page.goto(`/admin/collections/artworks/${id}?locale=en`)
  await page.locator('.doc-controls__popup button').first().click()
  await page.locator('#action-unpublish-locale').click()
  await dialog.getByRole('button', { name: /确认|确定/ }).click()
  await expect.poll(async () => (await request.get(`/en/works/${slug}`)).status()).toBe(404)
  expect((await request.get(`/zh/works/${slug}`)).status()).toBe(200)
  await expect(page.locator('li', { hasText: '英文' }).filter({ hasText: '未发布' }).first()).toBeVisible()
})

test('publishes a new work without saving a draft first, and duplicates it privately', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  await cms.upload('direct-plate.webp', 'Direct plate')
  await signIn(page)
  await page.goto('/admin/collections/artworks/create?locale=zh')
  await page.getByLabel(/界面语言|Interface language/).selectOption('zh')
  await expect(page.locator('#action-save')).toHaveText('发布中文')
  await page.waitForLoadState('networkidle')
  await page.locator('#field-title').fill('直接发布的作品')
  await page.locator('#field-images').getByRole('button', { name: /选择|从现有/ }).first().click()
  await page.locator('.list-drawer').getByText('direct-plate', { exact: false }).first().click()
  await page.locator('#action-save').click()
  await page.getByRole('dialog').last().getByRole('button', { name: '发布中文' }).click()
  await expect(page).toHaveURL(/\/artworks\/\d+/)
  const id = Number(/artworks\/(\d+)/.exec(page.url())?.[1])
  await expect.poll(async () => (await (await request.get(`/api/artworks/${id}?locale=zh`)).json()).title).toBe('直接发布的作品')
  await page.locator('.doc-controls__popup button').first().click()
  await page.locator('#action-duplicate').click()
  await expect(page).not.toHaveURL(new RegExp(`/artworks/${id}(\\?|$)`))
  const copy = Number(/artworks\/(\d+)/.exec(page.url())?.[1])
  for (const locale of ['zh', 'en']) expect((await request.get(`/api/artworks/${copy}?locale=${locale}`)).status()).toBe(404)
})

test('publishes the other types of content one language at a time', async ({ cms, page, request }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(10_000)
  const poster = await cms.upload('one-language-poster.webp', 'One language poster')
  const contents = [
    { collection: 'exhibitions', missing: '未发布，缺海报、开始日期', data: { poster, startDate: '2081-01-01' } },
    { collection: 'articles', missing: '未发布，缺正文或摘要', data: { summary: '只有摘要的节选', publishedAt: '2081-01-01' } },
    { collection: 'publications', missing: '未发布', data: { publishedAt: '2081-01-01' } },
    { collection: 'biographyEvents', missing: '未发布，缺日期', data: { dateValue: '2081', datePrecision: 'year' } },
  ]
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/admin')
  await page.getByLabel(/界面语言|Interface language/).selectOption('zh')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh')
  for (const { collection, missing, data } of contents) {
    const id = await cms.create(collection, { title: `逐语言${collection}` }, '?draft=true&locale=zh')
    const address = `/admin/collections/${collection}/${id}?locale=zh`
    await page.goto(address)
    await expect(page.getByRole('listitem').filter({ hasText: `中文 ${missing}` })).toBeVisible()
    if (missing !== '未发布') {
      await page.locator('#action-save').click()
      if (collection === 'articles') {
        // Chinese cannot be chosen while it lacks what it needs.
        await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^中文/ })).toBeDisabled()
        await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
      } else {
        await page.getByRole('dialog').getByRole('button', { name: '发布中文' }).click()
        await expect(page.getByText(/^发布前请(添加|填写)/).first()).toBeVisible()
      }
    }
    await page.screenshot({ path: `test-results/languages-${collection}.png` })
    await cms.update(`/api/${collection}/${id}?locale=zh&draft=true`, data)
    await page.goto(address)
    await page.locator('#action-save').click()
    if (collection === 'articles') await page.getByRole('dialog').getByRole('checkbox', { name: /^中文/ }).check()
    await page.getByRole('dialog').getByRole('button', { name: '发布中文' }).click()
    await expect(page.getByRole('listitem').filter({ hasText: '中文 已发布' })).toBeVisible()
    expect((await request.get(`/api/${collection}/${id}?locale=zh`)).status(), collection).toBe(200)
    expect((await request.get(`/api/${collection}/${id}?locale=en`)).status(), collection).toBe(404)
  }
  await page.goto('/zh/timeline?from=2081&to=2081&types=biography,exhibition,article,publication')
  await expect(page.getByText(/逐语言/)).toHaveCount(4)
  await page.goto('/en/timeline?from=2081&to=2081&types=biography,exhibition,article,publication')
  await expect(page.getByText(/逐语言/)).toHaveCount(0)
})

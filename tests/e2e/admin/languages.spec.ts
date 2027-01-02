import { expect, type Page } from '@playwright/test'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { test, textBody } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

async function signIn(page: Page) {
  await signInPageWithMfaSession(page, 'editor')
}

const statusBar = (page: Page) => page.getByRole('group', { name: /Language status|语言状态/ })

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
  await expect(publish).toHaveText('发布…')
  await page.waitForLoadState('networkidle')
  await title.fill('双语验收作品')
  await page.getByRole('button', { name: '保存草稿' }).click()
  await expect(page).toHaveURL(/\/artworks\/\d+/)
  const id = Number(/artworks\/(\d+)/.exec(page.url())?.[1])
  await expect(statusBar(page)).toContainText('中文 原文 未发布')
  await expect(statusBar(page).getByRole('button', { name: '主图' }).first()).toBeVisible()

  // Publishing without the image is refused: the language cannot be chosen.
  await publish.click()
  await expect(dialog.getByRole('checkbox', { name: /^中文/ })).toBeDisabled()
  await dialog.getByRole('button', { name: '取消' }).click()
  const image = await cms.upload('language-plate-2.webp', 'Language plate two')
  await cms.update(`/api/artworks/${id}?locale=zh&draft=true`, { images: [image], dateValue: '1985', datePrecision: 'year' })
  await page.reload()
  await publish.click()
  await dialog.getByRole('checkbox', { name: /^中文/ }).check()
  await dialog.getByRole('button', { name: '发布中文' }).click()
  await expect(statusBar(page)).toContainText('中文 原文 已发布')
  const { slug } = await (await cms.request.get(`/api/artworks/${id}`)).json()
  expect((await request.get(`/zh/works/${slug}`)).status()).toBe(200)
  expect((await request.get(`/en/works/${slug}`)).status()).toBe(404)

  // The English is written beside the Chinese and published on its own.
  await page.reload()
  await expect(page.locator('#field-_other_title')).toHaveValue('')
  await page.locator('#field-_other_title').fill('Bilingual acceptance')
  const englishBody = page.locator('.language-pair--of-body [contenteditable="true"]').nth(1)
  await englishBody.click()
  await page.keyboard.type('An English work introduction')
  await page.locator('#field-catalogueNumber').fill('YYH-77')
  await publish.click()
  await expect(dialog.getByRole('checkbox', { name: /^中文/ })).toBeChecked()
  // Chinese is not public with English only: no shared change reaches a public Chinese page yet, because it is chosen too.
  await expect(dialog.getByRole('listitem')).toHaveCount(0)
  // The list appears in a region that is already on the page, which a screen reader announces.
  await expect(dialog.getByRole('status')).toHaveCount(1)
  await dialog.getByRole('checkbox', { name: /^中文/ }).uncheck()
  await dialog.getByRole('checkbox', { name: /^英文/ }).check()
  // Publishing English alone also changes what the public Chinese page shows, and the dialog says so at once.
  await expect(dialog).toContainText('以下内容两种语言共用，中文页面也会同时更新：')
  await expect(dialog.getByRole('status').getByRole('listitem')).toHaveText([/^作品编号：.*→ YYH-77$/])
  await dialog.getByRole('checkbox', { name: /^中文/ }).check()
  // Both pages are updated by this publication, and the list says so with what each value was and will be.
  await expect(dialog).toContainText('以下内容两种语言共用，两个页面都会更新：')
  await expect(dialog.getByRole('listitem')).toHaveText([/^作品编号：.*→ YYH-77$/])
  await dialog.getByRole('checkbox', { name: /^中文/ }).uncheck()
  await expect(dialog.getByRole('listitem')).toHaveText([/^作品编号：.*→ YYH-77$/])
  await page.screenshot({ path: 'test-results/languages-publish.png' })
  await dialog.getByRole('button', { name: '发布英文' }).click()
  await expect.poll(async () => (await request.get(`/en/works/${slug}`)).status()).toBe(200)
  const chinesePage = await (await request.get(`/zh/works/${slug}`)).text()
  expect(chinesePage).toContain('双语验收作品')
  expect(chinesePage).toContain('hrefLang="en"')

  // A change to the original asks for the translation to be checked, in the translation's own column.
  await page.reload()
  await title.fill('双语验收作品（修订）')
  await publish.click()
  await dialog.getByRole('button', { name: '发布中文' }).click()
  const review = page.getByText('英文待复核：原文已修改。')
  await expect(review).toBeVisible()
  const [reviewBox, englishBox] = [await review.boundingBox(), await page.locator('#field-_other_title').boundingBox()]
  expect(reviewBox!.x).toBeGreaterThan(englishBox!.x - 1)
  await page.screenshot({ path: 'test-results/languages-review.png' })
  await page.getByRole('button', { name: '译文仍有效' }).click()
  await expect(page.getByText('英文待复核：原文已修改。')).toHaveCount(0)
  expect(await (await request.get(`/en/works/${slug}`)).text()).toContain('Bilingual acceptance')

  // Takes down the English page only, from the publish dialog.
  await page.reload()
  await publish.click()
  await dialog.getByRole('button', { name: '下线英文…' }).click()
  await new Promise((resolve) => setTimeout(resolve, 600)) // the confirmation ignores clicks for half a second
  await dialog.getByRole('button', { name: '确认下线英文' }).click()
  await expect.poll(async () => (await request.get(`/en/works/${slug}`)).status()).toBe(404)
  expect((await request.get(`/zh/works/${slug}`)).status()).toBe(200)
  await expect(statusBar(page)).toContainText('英文 译文 未发布')
})

test('publishes a new work without saving a draft first, and duplicates it privately', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  await cms.upload('direct-plate.webp', 'Direct plate')
  await signIn(page)
  await page.goto('/admin/collections/artworks/create?locale=zh')
  await page.getByLabel(/界面语言|Interface language/).selectOption('zh')
  await page.waitForLoadState('networkidle')
  await page.locator('#field-title').fill('直接发布的作品')
  await page.locator('#field-images').getByRole('button', { name: /选择|从现有/ }).first().click()
  await page.locator('.list-drawer').getByText('direct-plate', { exact: false }).first().click()
  // A new record has no draft to publish yet: it is saved first.
  await page.getByRole('button', { name: '保存草稿' }).click()
  await expect(page).toHaveURL(/\/artworks\/\d+/)
  const id = Number(/artworks\/(\d+)/.exec(page.url())?.[1])
  await page.locator('#action-save').click()
  const dialog = page.getByRole('dialog').last()
  await dialog.getByRole('checkbox', { name: /^中文/ }).check()
  await dialog.getByRole('button', { name: '发布中文' }).click()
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
    { collection: 'exhibitions', missing: '海报', data: { poster, startDate: '2081-01-01', body: plainTextBody(['展览前言。']) } },
    { collection: 'articles', missing: '正文', data: { body: textBody('只有正文。'), publishedAt: '2081-01-01' } },
    { collection: 'publications', missing: '', data: { publishedAt: '2081-01-01' } },
    { collection: 'biographyEvents', missing: '日期', data: { dateValue: '2081', datePrecision: 'year', body: plainTextBody(['逐语言生平正文。']) } },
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
    await expect(statusBar(page)).toContainText('中文 原文 未发布')
    if (missing) await expect(statusBar(page).getByRole('button', { name: missing }).first()).toBeVisible()
    if (missing) {
      // Chinese cannot be chosen while it lacks what it needs.
      await page.locator('#action-save').click()
      await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^中文/ })).toBeDisabled()
      await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
    }
    await page.screenshot({ path: `test-results/languages-${collection}.png` })
    await cms.update(`/api/${collection}/${id}?locale=zh&draft=true`, data)
    await page.goto(address)
    await page.locator('#action-save').click()
    await page.getByRole('dialog').getByRole('checkbox', { name: /^中文/ }).check()
    await page.getByRole('dialog').getByRole('button', { name: '发布中文' }).click()
    await expect(statusBar(page)).toContainText('中文 原文 已发布')
    expect((await request.get(`/api/${collection}/${id}?locale=zh`)).status(), collection).toBe(200)
    expect((await request.get(`/api/${collection}/${id}?locale=en`)).status(), collection).toBe(404)
  }
  await page.goto('/zh/timeline?from=2081&to=2081&types=biography,exhibition,article,publication')
  await expect(page.getByText(/逐语言/)).toHaveCount(4)
  await page.goto('/en/timeline?from=2081&to=2081&types=biography,exhibition,article,publication')
  await expect(page.getByText(/逐语言/)).toHaveCount(0)
})

// A record opened in a drawer from another record has its own status bar; the page behind keeps its own.
test('shows the language status of each record in its own place when a drawer opens over a page', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const image = await cms.upload('drawer-status.webp', 'Drawer status')
  const work = await cms.create('artworks', { title: 'Drawer work', slug: 'drawer-work', images: [image] }, '?draft=true&locale=en')
  const article = await cms.create('articles', { title: 'Drawer article', body: textBody('Excerpt body'), type: 'literature', relatedArtworks: [work], publishedAt: '2081-01-01' }, '?draft=true&locale=en')
  await page.goto(`/admin/collections/articles/${article}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await expect(statusBar(page)).toHaveCount(1)
  await page.locator('#field-relatedArtworks').getByRole('button', { name: /^(Edit|编辑)/ }).first().click()
  const drawer = page.locator('.drawer__content, .doc-drawer').first()
  await expect(drawer.locator('#field-title').first()).toBeVisible()
  await expect(drawer.getByRole('group', { name: /Language status|语言状态/ })).toHaveCount(1)
  await expect(drawer.getByRole('group', { name: /Language status|语言状态/ })).toContainText(/Needs|缺/)
  // The page behind the drawer keeps its own bar: two bars in all, one of them in the drawer.
  await expect(page.getByRole('group', { name: /Language status|语言状态/ })).toHaveCount(2)
  await page.screenshot({ path: 'test-results/language-status-drawer.png' })
})

// "Needs Main image" takes the keyboard focus to the field it names, on its first button.
test('moves the keyboard focus to the first button of an image field named in the language status', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const id = await cms.create('artworks', { title: 'Focus work', slug: 'focus-work' }, '?draft=true&locale=en')
  await page.goto(`/admin/collections/artworks/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await statusBar(page).getByRole('button', { name: /primary image|主图/ }).first().click()
  const focused = () => page.evaluate(() => {
    const element = document.activeElement
    return { inField: Boolean(element?.closest('#field-images')), tag: element?.tagName, isUsable: element instanceof HTMLButtonElement && !element.disabled }
  })
  await expect.poll(focused).toEqual({ inField: true, tag: 'BUTTON', isUsable: true })
})

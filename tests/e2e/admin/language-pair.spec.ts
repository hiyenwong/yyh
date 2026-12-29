import { expect, type Locator, type Page } from '@playwright/test'
import { test, textBody } from './archive-fixtures'

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}

const isBeside = async (left: Locator, right: Locator) => {
  const [a, b] = await Promise.all([left.boundingBox(), right.boundingBox()])
  return Boolean(a && b && b.x > a.x + a.width - 1 && Math.abs(b.y - a.y) < 5)
}
const isBelow = async (upper: Locator, lower: Locator) => {
  const [a, b] = await Promise.all([upper.boundingBox(), lower.boundingBox()])
  return Boolean(a && b && b.y >= a.y + a.height - 1 && Math.abs(b.x - a.x) < 5)
}

const statusBar = (page: Page) => page.getByRole('group', { name: /Language status|语言状态/ })

test('writes an article in both languages at once and publishes the languages one by one', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  // The page has one form for both languages: English opens the Chinese one.
  await page.goto('/admin/collections/articles/create?locale=en')
  await expect(page).toHaveURL(/locale=zh/)
  const title = page.locator('#field-title')
  const englishTitle = page.locator('#field-_other_title')
  await expect(page.locator('#field-baseLocale')).toContainText('Chinese')
  expect(await isBeside(title, englishTitle)).toBe(true)
  await title.fill('并排标题')
  await englishTitle.fill('Side By Side Title')
  await page.locator('#field-source').fill('并排来源')
  await page.locator('#field-_other_source').fill('Side by side source')
  await page.screenshot({ path: 'test-results/language-pair-wide.png' })
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/collections\/articles\/\d+/)
  const id = Number(/articles\/(\d+)/.exec(page.url())?.[1])
  // A16 后正文必填：并排表单里的图文正文用 API 补上（与 UI 填写的文字字段互不干扰）。
  await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { body: textBody('并排正文') })
  await cms.update(`/api/articles/${id}?draft=true&locale=en`, { body: textBody('Side by side body') })
  await page.reload()
  await expect(page.locator('#field-title')).toHaveValue('并排标题')
  await expect(title).toHaveValue('并排标题')
  await expect(englishTitle).toHaveValue('Side By Side Title')
  const saved = await (await page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`)).json()
  expect(saved).toMatchObject({ slug: 'side-by-side-title', baseLocale: 'zh', title: { zh: '并排标题', en: 'Side By Side Title' } })
  expect((await request.get('/zh/articles/side-by-side-title')).status()).toBe(404)

  // Nothing is chosen at first, because neither language has been public.
  await page.getByRole('button', { name: 'Publish…' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: /^Chinese/ })).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: /^English/ })).not.toBeChecked()
  await dialog.getByRole('checkbox', { name: /^Chinese/ }).check()
  await dialog.getByRole('button', { name: 'Publish Chinese', exact: true }).click()
  await expect(statusBar(page)).toContainText('Chinese original published')
  expect((await request.get('/zh/articles/side-by-side-title')).status()).toBe(200)
  expect((await request.get('/en/articles/side-by-side-title')).status()).toBe(404)

  // Both languages change, and only English is published. The public Chinese stays as it was.
  await title.fill('并排标题（改）')
  await englishTitle.fill('Side By Side Title Revised')
  await page.getByRole('button', { name: 'Publish…' }).click()
  await expect(dialog.getByRole('checkbox', { name: /^Chinese/ })).toBeChecked()
  await dialog.getByRole('checkbox', { name: /^Chinese/ }).uncheck()
  await dialog.getByRole('checkbox', { name: /^English/ }).check()
  await page.screenshot({ path: 'test-results/language-pair-publish.png' })
  await dialog.getByRole('button', { name: 'Publish English', exact: true }).click()
  await expect(statusBar(page)).toContainText('English translation published')
  const english = await (await request.get('/api/articles/' + id + '?locale=en')).json()
  const chinese = await (await request.get('/api/articles/' + id + '?locale=zh')).json()
  expect([english.title, chinese.title]).toEqual(['Side By Side Title Revised', '并排标题'])
  await expect(statusBar(page)).toContainText('Chinese original published, newer draft')
  await page.reload()
  await expect(title).toHaveValue('并排标题（改）')
})

test('stacks the Chinese field above the English one when the form is narrow', async ({ page }) => {
  await signIn(page)
  await page.goto('/admin/collections/articles/create?locale=zh')
  const [title, englishTitle] = [page.locator('#field-title'), page.locator('#field-_other_title')]
  const editors = page.locator('.language-pair--rich .row__fields > *')
  const [body, englishBody] = [editors.nth(0), editors.nth(1)]
  await page.setViewportSize({ width: 1440, height: 1000 })
  expect(await isBeside(title, englishTitle)).toBe(true)
  expect(await isBeside(body, englishBody)).toBe(true)
  // An editor needs more room than a text field, so it stacks first.
  await page.setViewportSize({ width: 1100, height: 900 })
  expect(await isBeside(title, englishTitle)).toBe(true)
  expect(await isBelow(body, englishBody)).toBe(true)
  await page.setViewportSize({ width: 390, height: 900 })
  expect(await isBelow(title, englishTitle)).toBe(true)
  expect(await isBelow(body, englishBody)).toBe(true)
  await page.screenshot({ path: 'test-results/language-pair-narrow.png' })
})

test('opens and saves an article that has no English text, and shows what English still needs', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  // Published in Chinese only, as before the two languages were published apart.
  const id = await cms.create('articles', { title: '历史文章', body: textBody('只有中文正文') }, '?draft=true&locale=zh')
  await cms.update(`/api/articles/${id}?locale=zh`, { _status: 'published' })
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await expect(page.locator('#field-title')).toHaveValue('历史文章')
  await expect(page.locator('#field-_other_title')).toHaveValue('')
  await page.locator('#field-source').fill('旧报纸')
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
  await expect(page.getByText('Draft saved successfully.')).toBeVisible()
  await expect(statusBar(page)).toContainText('English translation not published')
  await expect(statusBar(page).getByRole('button', { name: /title/ })).toBeVisible()
  await page.getByRole('button', { name: 'Publish…' }).click()
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^English/ })).toBeDisabled()
})

test('publishes a quote written in one language only', async ({ page, request }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.goto('/admin/collections/quotes/create?locale=zh')
  await page.getByRole('button', { name: 'Publish changes' }).click()
  await expect(page.getByText('Enter the quote in at least one language before publishing.')).toBeVisible()
  await page.locator('#field-_other_text').fill('Only an English quote.')
  await page.getByRole('button', { name: 'Publish changes' }).click()
  await expect(page).toHaveURL(/\/admin\/collections\/quotes\/\d+/)
  const id = Number(/quotes\/(\d+)/.exec(page.url())?.[1])
  await expect.poll(async () => (await (await request.get(`/api/quotes/${id}?locale=en`)).json()).text).toBe('Only an English quote.')
  await expect(page.locator('#field-_other_text')).toHaveValue('Only an English quote.')
})

// A wide picture in the text stays inside the column of its own language, at the widths where the columns sit side by side.
const body = (media: number) => ({
  root: {
    type: 'root', version: 1, direction: null, format: '', indent: 0,
    children: [{ type: 'upload', version: 3, format: '', id: `u${media}`, relationTo: 'media', value: media, fields: null }],
  },
})
for (const width of [1440, 1024]) {
  test(`keeps a landscape picture inside its own column at ${width}px wide`, async ({ cms, page }) => {
    page.setDefaultTimeout(10_000)
    await signIn(page)
    await page.setViewportSize({ width, height: 1000 })
    const [zhImage, enImage] = [await cms.upload(`wide-zh-${width}.webp`, '宽图'), await cms.upload(`wide-en-${width}.webp`, 'Wide')]
    const id = await cms.create('articles', { title: `图片${width}`, summary: '摘', body: body(zhImage), publishedAt: '2081-01-01' }, '?draft=true&locale=zh')
    await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: `Picture ${width}`, summary: 'Excerpt', body: body(enImage) })
    await page.goto(`/admin/collections/articles/${id}?locale=zh`)
    await page.waitForLoadState('networkidle')
    const columns = page.locator('.language-pair--of-body .row__fields > *')
    const images = page.locator('.language-pair--of-body .row__fields > * [class*="LexicalEditorTheme__upload"] img')
    await expect(images).toHaveCount(2)
    await expect(images.first()).toBeVisible()
    await expect(images.nth(1)).toBeVisible()
    for (const index of [0, 1]) {
      const [column, image] = [await columns.nth(index).boundingBox(), await images.nth(index).boundingBox()]
      expect(image && column && image.x >= column.x - 1 && image.x + image.width <= column.x + column.width + 1).toBe(true)
    }
    await page.screenshot({ path: `/tmp/yyh-shots/3-image-${width}.png` })
  })
}

// The menu item "publish Chinese" on a quote sends publishSpecificLocale=zh. Visitors keep reading the old English.
test('publishing only Chinese of a quote leaves the public English alone, from the real request', async ({ cms, request }) => {
  const id = await cms.create('quotes', { text: 'Public English', _other_text: undefined, _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: '公开中文' })
  await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '新中文', _other_text: 'Typed English', _base_text: 'Public English', _status: 'published' })
  const read = async (locale: string, draft = false) => (await (await request.get(`/api/quotes/${id}?locale=${locale}&fallback-locale=null${draft ? '&draft=true' : ''}`)).json()).text
  expect(await read('en')).toBe('Public English')
  expect(await read('zh')).toBe('新中文')
})

// After "publish Chinese" with English left as a draft, the page says there is something unpublished, without a reload.
test('shows unpublished changes at once after only one language of a quote was published', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const id = await cms.create('quotes', { text: 'Public English', _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: '公开中文' })
  await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '公开中文', _status: 'published' })
  await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await page.locator('#field-text').fill('新的中文')
  await page.locator('#field-_other_text').fill('A draft English')
  await page.locator('#action-save-popup, .form-submit .popup-button').first().click()
  await page.getByRole('button', { name: /^(Publish in|发布)\s*(简体中文|Chinese)|简体中文/ }).first().click()
  await expect(page.getByText(/Draft saved|Updated successfully|已更新|成功/).first()).toBeVisible()
  await page.screenshot({ path: '/tmp/quote-one-language.png' })
  const status = page.locator('.doc-controls__status, .status')
  await expect(status.first()).not.toHaveText(/^\s*(Status:\s*)?(Published|已发布)\s*$/)
  await expect(page.locator('#action-save')).toBeEnabled()
})

// On the running server: a take-down of what a filtered list shows leaves the entries it does not show public.
test('a bulk take-down of a filtered list does not take down what the list does not show', async ({ cms, request }) => {
  const made = async (label: string) => {
    const id = await cms.create('articles', { title: `Real Bulk ${label}`, body: textBody('Body'), type: 'literature' }, '?draft=true&locale=en')
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: `真实批量${label}`, body: textBody('正文') })
    return id
  }
  const [shown, englishOnly] = [await made('zh'), await made('en')]
  await cms.update(`/api/articles/${shown}?locale=zh`, { _status: 'published' })
  await cms.update(`/api/articles/${englishOnly}?locale=en`, { _status: 'published' })
  const where = `where[and][0][_status][not_equals]=draft&where[and][1][and][0][_status][not_equals]=draft&where[and][2][id][in]=${shown},${englishOnly}`
  const down = await cms.request.patch(`/api/articles?locale=zh&${where}`, { headers: cms.headers, data: { _status: 'draft' } })
  expect(down.ok(), await down.text()).toBeTruthy()
  expect((await down.json()).docs.map((doc: { id: number }) => doc.id)).toEqual([shown])
  // What visitors see: the entry the list did not show is still public, and the one it showed is gone.
  expect((await request.get(`/api/articles/${englishOnly}?locale=en`)).status()).toBe(200)
  expect((await request.get(`/api/articles/${shown}?locale=zh`)).status()).toBe(404)
})

// The menu of the publish button names both languages, in the language of the interface, so English can be published alone.
for (const [ui, entries] of [['en', ['Publish in 简体中文', 'Publish in English']], ['zh', ['发布到简体中文', '发布到英文']]] as const) {
  test(`publishes one language of a quote from the menu of the publish button (${ui})`, async ({ cms, page, baseURL, request }) => {
    page.setDefaultTimeout(10_000)
    await signIn(page)
    await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
    await page.setViewportSize({ width: 1440, height: 1000 })
    const id = await cms.create('quotes', { text: 'Menu English', _status: 'draft' }, '?locale=en&draft=true')
    await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: '菜单中文' })
    await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
    await page.waitForLoadState('networkidle')
    await page.locator('#action-save-popup, .form-submit .popup-button').first().click()
    const items = page.locator('#publish-zh, #publish-en')
    await expect(items).toHaveText([...entries])
    await page.locator('#publish-en').click()
    await expect.poll(async () => (await request.get(`/api/quotes/${id}?locale=en&fallback-locale=null`)).status()).toBe(200)
    // The Chinese draft stays unpublished.
    expect((await (await request.get(`/api/quotes/${id}?locale=zh&fallback-locale=null`)).json()).text ?? null).toBeNull()
  })
}

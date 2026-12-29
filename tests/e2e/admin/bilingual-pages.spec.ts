import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { test } from './archive-fixtures'

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}

// Names the elements that stick out, when there are any. The closed menu sits off screen on purpose.
const sideScroll = (page: Page) => page.evaluate(() => {
  if (document.documentElement.scrollWidth <= document.documentElement.clientWidth) return []
  return [...document.querySelectorAll('body *')]
    .filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && getComputedStyle(element).position !== 'fixed')
    .slice(0, 6).map((element) => `${element.tagName}.${String(element.className).slice(0, 40)}`)
})

test('saves the About page in both languages at once, and says it is public', async ({ page, request }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.goto('/admin/globals/aboutPage?locale=zh')
  await expect(page.getByRole('note')).toContainText(/saving makes the Chinese and the English public at once|保存后，中文和英文立即公开/)
  const save = page.getByRole('button', { name: /^(保存并公开|Save and make public)$/ })
  await expect(save).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.locator('#field-title').fill('关于')
  await page.locator('#field-_other_title').fill('About the artist')
  await save.click()
  await expect(page.getByText(/更新成功|Updated successfully/)).toBeVisible()
  const about = await (await request.get('/api/globals/aboutPage?locale=all&depth=0')).json()
  expect(about.title).toMatchObject({ zh: '关于', en: 'About the artist' })
})

test('shows both titles in the list, and a missing item can be reached from the language bar', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  const id = await cms.create('articles', { title: '列表中文标题', _other_title: 'List English Title' }, '?draft=true&locale=zh')
  await page.goto('/admin/collections/articles?locale=zh')
  const row = page.getByRole('row').filter({ hasText: '列表中文标题' })
  await expect(row).toContainText('List English Title')

  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  const bar = page.getByRole('group', { name: /Language status|语言状态/ })
  await expect(bar).toContainText(/original|原文/)
  await expect(bar).toContainText(/translation|译文/)
  // The English column holds the translation's own status.
  const [chinese, english] = await Promise.all([bar.locator('> div').nth(0).boundingBox(), bar.locator('> div').nth(1).boundingBox()])
  expect(english!.x).toBeGreaterThan(chinese!.x + chinese!.width - 1)
  await page.waitForLoadState('networkidle')
  await bar.getByRole('button', { name: /body|summary|正文|摘要/ }).last().click()
  // Focus lands in the English side of the field that is missing.
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[id^="field-_other_"], .language-pair--rich .row__fields > :nth-child(2)')))).toBe(true)
})

test('previews the home page in Chinese first, then in English, and keeps the choice', async ({ page }) => {
  page.setDefaultTimeout(15_000)
  await signIn(page)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto('/admin/globals/homePage?locale=zh')
  const choice = page.getByRole('group', { name: /Preview language|预览语言/ })
  const frame = page.locator('iframe')
  await expect(choice.getByRole('button', { name: '中文' })).toHaveAttribute('aria-pressed', 'true')
  await expect(frame).toHaveAttribute('src', /\/zh\/preview\/home/)
  await choice.getByRole('button', { name: 'English' }).click()
  await expect(frame).toHaveAttribute('src', /\/en\/preview\/home/)
  await page.locator('#field-_other_introduction').fill('Typed but not saved')
  await expect(choice).toContainText(/Save to update the preview|保存后更新预览/)
  await page.reload()
  await expect(page.getByRole('group', { name: /Preview language|预览语言/ }).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => window.localStorage.clear())
})

for (const width of [320, 390]) {
  test(`fits ${width}px screens without sideways scrolling`, async ({ cms, page }) => {
    page.setDefaultTimeout(10_000)
    await signIn(page)
    const id = await cms.create('articles', { title: `窄屏文章${width}`, _other_title: `Narrow article ${width}` }, '?draft=true&locale=zh')
    await page.setViewportSize({ width, height: 800 })
    for (const path of [`/admin/collections/articles/${id}?locale=zh`, '/admin/collections/articles?locale=zh', '/admin/globals/aboutPage?locale=zh', '/admin/globals/homePage?locale=zh']) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      expect(await sideScroll(page), `${path} at ${width}px`).toEqual([])
    }
    await page.goto(`/admin/collections/articles/${id}?locale=zh`)
    const bar = page.getByRole('group', { name: /Language status|语言状态/ })
    const [first, second] = await Promise.all([bar.locator('> div').nth(0).boundingBox(), bar.locator('> div').nth(1).boundingBox()])
    expect(second!.y).toBeGreaterThan(first!.y)
  })
}

test('keeps English that someone else changed while the form was open, and says when it would be overwritten', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  const id = await cms.create('articles', { title: '并发中文', _other_title: 'Race A', summary: '摘要' }, '?draft=true&locale=zh')
  const saved = () => page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`).then((response) => response.json())
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await cms.update(`/api/articles/${id}?locale=en&draft=true`, { title: 'Race B' })
  await page.locator('#field-title').fill('并发中文改')
  await page.getByRole('button', { name: /Save Draft|保存草稿/ }).click()
  await expect(page.locator('#field-_other_title')).toHaveValue('Race B')
  expect((await saved()).title).toMatchObject({ zh: '并发中文改', en: 'Race B' })

  // Now the English itself is edited from a page that no longer shows the latest.
  await page.reload()
  await page.waitForLoadState('networkidle')
  await cms.update(`/api/articles/${id}?locale=en&draft=true`, { title: 'Race C' })
  await page.locator('#field-_other_title').fill('Race D')
  await page.getByRole('button', { name: /Save Draft|保存草稿/ }).click()
  await expect(page.getByText(/changed by someone else|被别人改过/)).toBeVisible()
  expect((await saved()).title.en).toBe('Race C')
})

test('saves an old image and an old term that have no English text, changing only the Chinese', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  // Written in Chinese only, as the older records were.
  const buffer = await sharp({ create: { width: 64, height: 40, channels: 3, background: '#7a6d58' } }).webp().toBuffer()
  const uploaded = await cms.request.post('/api/media?locale=zh', {
    headers: cms.headers,
    multipart: { file: { name: 'no-english-plate.webp', mimeType: 'image/webp', buffer }, _payload: JSON.stringify({ alt: '没有英文的图', credit: '旧署名', copyright: '旧署名' }) },
  })
  expect(uploaded.ok(), await uploaded.text()).toBeTruthy()
  const image = (await uploaded.json()).doc.id as number
  const term = await cms.create('taxonomyTerms', { kind: 'genre', slug: 'no-english-term', name: '没有英文的词条' }, '?locale=zh')
  await page.goto(`/admin/collections/media/${image}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await page.locator('#field-credit').fill('新的署名')
  await page.getByRole('button', { name: /^(保存并公开|Save and make public)$/ }).click()
  await expect(page.getByText(/更新成功|Updated successfully/)).toBeVisible()
  const media = await (await page.request.get(`/api/media/${image}?locale=all&depth=0`)).json()
  expect(media.credit).toBe('新的署名')
  expect(media.alt.en ?? null).toBeNull()

  await page.goto(`/admin/collections/taxonomyTerms/${term}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await page.locator('#field-name').fill('改过的词条')
  await page.getByRole('button', { name: /^(保存并公开|Save and make public)$/ }).click()
  await expect(page.getByText(/更新成功|Updated successfully/)).toBeVisible()
  const saved = await (await page.request.get(`/api/taxonomyTerms/${term}?locale=all&depth=0`)).json()
  expect(saved.name.zh).toBe('改过的词条')
  expect(saved.name.en ?? null).toBeNull()
})

// The Chinese text is guarded like the English one: an old page that changes only the English keeps what someone else saved in Chinese.
test('keeps the Chinese that someone else changed when only the English is edited, and refuses when both were edited', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  const id = await cms.create('articles', { title: 'Own B', summary: 'Excerpt' }, '?draft=true&locale=en')
  await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '原中文', summary: '摘录' })
  const saved = () => page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`).then((response) => response.json())
  const saveDraft = page.getByRole('button', { name: /Save Draft|保存草稿/ })
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')

  // Someone else changes the Chinese title; this old page changes only the English one.
  await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '别人刚存的中文' })
  await page.locator('#field-_other_title').fill('My English')
  await saveDraft.click()
  await expect(page.locator('#field-title')).toHaveValue('别人刚存的中文')
  expect((await saved()).title).toMatchObject({ zh: '别人刚存的中文', en: 'My English' })

  // A second save from the same page, with the English changed again, is not refused.
  await page.locator('#field-_other_title').fill('My English again')
  await saveDraft.click()
  await expect(page.getByText(/changed by someone else|被别人改过/)).toHaveCount(0)
  await expect.poll(async () => (await saved()).title.en).toBe('My English again')

  // Someone else changes the Chinese again, and this page changes it too: nothing is saved.
  await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '别人又改的中文' })
  await page.locator('#field-title').fill('我也改了中文')
  await page.locator('#field-_other_title').fill('English that is not saved')
  await saveDraft.click()
  await expect(page.getByText(/Chinese was changed by someone else.*\(Title\)|中文在你打开页面之后被别人改过/)).toBeVisible()
  expect((await saved()).title).toMatchObject({ zh: '别人又改的中文', en: 'My English again' })
})

test('keeps the Chinese of the About page that someone else saved, when an old page changes only the English', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  // A global is written with POST.
  const writeAbout = async (data: Record<string, unknown>) => expect((await cms.request.post('/api/globals/aboutPage?locale=zh', { headers: cms.headers, data })).ok()).toBeTruthy()
  await writeAbout({ quote: '原语录', _other_quote: 'Old quote' })
  await page.goto('/admin/globals/aboutPage?locale=zh')
  await page.waitForLoadState('networkidle')
  await writeAbout({ quote: '别人刚存的语录' })
  await page.locator('#field-_other_quote').fill('My English quote')
  await page.getByRole('button', { name: /^(保存并公开|Save and make public)$/ }).click()
  await expect(page.getByText(/更新成功|Updated successfully/)).toBeVisible()
  const about = await (await request.get('/api/globals/aboutPage?locale=all&depth=0')).json()
  expect(about.quote).toMatchObject({ zh: '别人刚存的语录', en: 'My English quote' })
})

// On the running server: a refused save with a new file leaves the old file in place for visitors.
test('keeps the old image file readable when a save with a new file is refused', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  // File replacement is admin-only; this continues to test PR #16's early refusal.
  expect((await cms.request.post('/api/users/login', { data: { email: 'admin@example.test', password: process.env.E2E_ADMIN_PASSWORD } })).ok()).toBeTruthy()
  const buffer = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#7a6d58' } }).png().toBuffer()
  const fresh = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#a33' } }).png().toBuffer()
  const uploaded = await cms.request.post('/api/media?locale=zh', {
    headers: cms.headers,
    multipart: { file: { name: 'refused-swap.png', mimeType: 'image/png', buffer }, _payload: JSON.stringify({ alt: '原中文', credit: 'S', copyright: 'S', _other_alt: 'Orig en' }) },
  })
  expect(uploaded.ok(), await uploaded.text()).toBeTruthy()
  const { id, filename } = (await uploaded.json()).doc as { id: number; filename: string }
  await cms.update(`/api/media/${id}?locale=zh`, { alt: '别人改的' })
  const swap = await cms.request.patch(`/api/media/${id}?locale=zh`, {
    headers: cms.headers,
    multipart: { file: { name: 'refused-swap-new.png', mimeType: 'image/png', buffer: fresh }, _payload: JSON.stringify({ alt: '我也改', _orig_alt: '原中文', _other_alt: 'Orig en', _base_alt: 'Orig en' }) },
  })
  expect(swap.status()).toBe(409)
  expect((await request.get(`/api/media/file/${filename}`)).status()).toBe(200)
  const after = await (await request.get(`/api/media/${id}?locale=zh`)).json()
  expect([after.filename, after.alt]).toEqual([filename, '别人改的'])
})

test('does not publish a quote draft that someone else saved and this page never showed', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  const id = await cms.create('quotes', { text: 'Z1', _other_text: 'E1', _status: 'published' }, '?locale=zh')
  await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await cms.update(`/api/quotes/${id}?draft=true&locale=zh`, { text: 'Z2' })
  await page.locator('#field-_other_text').fill('English from this page')
  await page.getByRole('button', { name: 'Publish changes', exact: true }).click()
  await expect(page.getByText(/Chinese was changed by someone else|中文在你打开页面之后被别人改过/)).toBeVisible()
  expect((await (await request.get(`/api/quotes/${id}?locale=zh`)).json()).text).toBe('Z1')
})

test('publishes the English of a quote that has no Chinese twice from the Chinese page', async ({ cms, page, request }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  const id = await cms.create('quotes', { text: 'English only', _status: 'published' }, '?locale=en')
  await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  const english = page.locator('#field-_other_text')
  for (const text of ['English only, once', 'English only, twice']) {
    await english.fill(text)
    const answer = page.waitForResponse((response) => response.url().includes(`/api/quotes/${id}`) && response.request().method() === 'PATCH')
    await page.getByRole('button', { name: 'Publish changes', exact: true }).click()
    expect((await answer).status()).toBe(200)
    await expect(page.getByText(/Chinese was changed by someone else|中文在你打开页面之后被别人改过/)).toHaveCount(0)
    await expect(page.locator('#field-text')).toHaveValue('')
  }
  const saved = await (await request.get(`/api/quotes/${id}?locale=all&depth=0&fallback-locale=null`)).json()
  expect([saved.text.en, saved.text.zh ?? null]).toEqual(['English only, twice', null])
})

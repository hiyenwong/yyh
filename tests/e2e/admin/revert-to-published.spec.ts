import { mkdirSync } from 'node:fs'
import { expect, request as playwrightRequest, type APIRequestContext, type Page } from '@playwright/test'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { test, textBody } from './archive-fixtures'
import { ensureMfaSessionToken } from './mfa-helpers'

// Where the screenshots of the status bar go (set it to compare two builds).
const shots = process.env.REVERT_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

async function openAsEditor(page: Page, cms: { request: APIRequestContext }, path: string, ui: 'en' | 'zh') {
  await page.context().addCookies((await cms.request.storageState()).cookies)
  await page.goto(path)
  // An edit page opened in English switches to the Chinese form once it has loaded. Acting before that rebuilds the page
  // under the click, which sent the request of a slow revert twice on a loaded machine.
  if (path.includes('locale=en')) await page.waitForURL(/locale=zh/)
  await page.getByLabel(/界面语言|Interface language/).selectOption(ui)
}

async function revert(page: Page, ui: 'en' | 'zh', name: string) {
  const status = page.locator('.doc-controls__status, .status').first()
  await expect(page.locator('#action-revert-to-published')).toBeVisible()
  await expect(status).toContainText(ui === 'zh' ? '已更改' : 'Changed')
  if (shots) await page.locator('.doc-controls').first().screenshot({ path: `${shots}/${name}-${ui}-bar.png` })
  await page.locator('#action-revert-to-published').click()
  const modal = page.locator('.confirmation-modal').first()
  await expect(modal).toBeVisible()
  if (shots) await modal.screenshot({ path: `${shots}/${name}-${ui}-modal.png` })
  await modal.locator('button', { hasText: ui === 'zh' ? /确认/ : /Confirm/ }).first().click()
}

for (const ui of ['en', 'zh'] as const) {
  test(`quote: going back to the published version in the ${ui} admin leaves what visitors read as it was`, async ({ cms, page, baseURL }) => {
    const visitor = await playwrightRequest.newContext({ baseURL })
    const read = async (locale: string) => (await (await visitor.get(`/api/quotes/${id}?locale=${locale}&depth=0`)).json()).text
    const id = await cms.create('quotes', { text: 'Public English', _status: 'published' }, '?locale=en')
    await cms.update(`/api/quotes/${id}?locale=zh`, { text: '公开中文', _status: 'published' })
    // The draft is in the language that is not on screen.
    const draftIn = ui === 'zh' ? 'en' : 'zh'
    await cms.update(`/api/quotes/${id}?locale=${draftIn}&draft=true`, { text: `未写完 ${draftIn} unfinished` })
    await openAsEditor(page, cms, `/admin/collections/quotes/${id}?locale=${ui}`, ui)
    await revert(page, ui, 'quote')
    await expect(page.locator('.status__value')).toHaveText(ui === 'zh' ? '已发布' : 'Published')
    await expect(page.locator('.payload-toast-item.toast-success, .Toastify__toast--success').first())
      .toContainText(ui === 'zh' ? '更新成功。' : 'Updated successfully.')
    expect({ en: await read('en'), zh: await read('zh') }).toEqual({ en: 'Public English', zh: '公开中文' })
    const draft = await (await cms.request.get(`/api/quotes/${id}?locale=${draftIn}&draft=true&depth=0`)).json()
    expect(draft.text).toBe(draftIn === 'en' ? 'Public English' : '公开中文')
    const versions = await (await cms.request.get(`/api/quotes/versions?locale=all&depth=0&where[parent][equals]=${id}`)).json()
    expect(JSON.stringify(versions.docs)).toContain(`未写完 ${draftIn} unfinished`)
    await page.reload()
    await expect(page.locator('.status__value')).toHaveText(ui === 'zh' ? '已发布' : 'Published')
    await visitor.dispose()
  })

  test(`home page: going back to the published version in the ${ui} admin leaves the public page as it was`, async ({ cms, page, baseURL }) => {
    const visitor = await playwrightRequest.newContext({ baseURL })
    const publish = (locale: string, introduction: string) => cms.request.post(`/api/globals/homePage?locale=${locale}`, { headers: cms.headers, data: { introduction, _status: 'published' } })
    expect((await publish('en', `Public intro ${ui}`)).ok()).toBeTruthy()
    expect((await publish('zh', `公开简介 ${ui}`)).ok()).toBeTruthy()
    const draftIn = ui === 'zh' ? 'en' : 'zh'
    const saved = await cms.request.post(`/api/globals/homePage?locale=${draftIn}&draft=true`, { headers: cms.headers, data: { introduction: `UNFINISHED ${draftIn}`, _status: 'draft' } })
    expect(saved.ok()).toBeTruthy()
    await openAsEditor(page, cms, `/admin/globals/homePage?locale=${ui}`, ui)
    await revert(page, ui, 'home')
    await expect(page.locator('.status__value')).toHaveText(ui === 'zh' ? '已发布' : 'Published')
    for (const locale of ['en', 'zh']) {
      const html = await (await visitor.get(`/${locale}`)).text()
      expect(html).not.toContain('UNFINISHED')
      expect(html).toContain(locale === 'en' ? `Public intro ${ui}` : `公开简介 ${ui}`)
    }
    const draft = await (await cms.request.get(`/api/globals/homePage?locale=${draftIn}&draft=true&depth=0`)).json()
    expect(draft.introduction).toBe(draftIn === 'en' ? `Public intro ${ui}` : `公开简介 ${ui}`)
    const versions = await (await cms.request.get('/api/globals/homePage/versions?locale=all&depth=0&limit=20')).json()
    expect(JSON.stringify(versions.docs)).toContain(`UNFINISHED ${draftIn}`)
    await visitor.dispose()
  })
}

test('a slow request keeps the window open on "Reverting..." and is sent once', async ({ cms, page }) => {
  const id = await cms.create('quotes', { text: 'Public English', _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=zh`, { text: '公开中文', _status: 'published' })
  await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: 'unfinished 未写完' })
  await openAsEditor(page, cms, `/admin/collections/quotes/${id}?locale=en`, 'en')
  let sent = 0
  await page.route(/\/discard-draft/, async (route) => {
    sent += 1
    await new Promise((resolve) => setTimeout(resolve, 2500))
    await route.continue()
  })
  await page.locator('#action-revert-to-published').click()
  const modal = page.locator('.confirmation-modal').first()
  await expect(modal).toBeVisible()
  const confirm = modal.locator('button', { hasText: /Confirm/ }).first()
  await confirm.click()
  // The window stays and shows the working label; clicking again sends nothing more.
  await expect(modal).toContainText('Reverting...')
  if (shots) await modal.screenshot({ path: `${shots}/quote-en-reverting.png` })
  await confirm.click({ force: true, timeout: 500 }).catch(() => undefined)
  await page.waitForTimeout(500)
  await expect(modal).toBeVisible()
  await expect(modal).toBeHidden({ timeout: 10_000 })
  expect(sent).toBe(1)
  await expect(page.locator('.status__value')).toHaveText('Published')
})

test('going back is refused while another editor has the quote open, and the page stays "Changed"', async ({ cms, page, browser, baseURL }) => {
  const id = await cms.create('quotes', { text: 'Public English', _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=zh`, { text: '公开中文', _status: 'published' })
  await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: 'unfinished of A' })
  // Editor B has the page open first; then editor A opens it and starts typing, which takes the lock.
  await openAsEditor(page, cms, `/admin/collections/quotes/${id}?locale=en`, 'en')
  // Editor A opens the quote, which takes the lock.
  const holder = await browser.newContext({ baseURL })
  const adminToken = await ensureMfaSessionToken(baseURL ?? 'http://127.0.0.1:3101', 'admin')
  await holder.addCookies([{ name: 'payload-token', value: adminToken, url: baseURL ?? 'http://127.0.0.1:3101', httpOnly: true, sameSite: 'Lax' }])
  const holderPage = await holder.newPage()
  await holderPage.goto(`/admin/collections/quotes/${id}?locale=zh`)
  await expect(holderPage.locator('#action-revert-to-published')).toBeVisible()
  // The lock is taken once A starts typing.
  await holderPage.locator('textarea').first().fill('A is typing')
  await expect.poll(async () => (await (await holder.request.get(`/api/payload-locked-documents?where[document.relationTo][equals]=quotes&where[document.value][equals]=${id}`)).json()).totalDocs).toBe(1)

  // Editor B tries to go back.
  await page.locator('#action-revert-to-published').click()
  const modal = page.locator('.confirmation-modal').first()
  await modal.locator('button', { hasText: /Confirm/ }).first().click()
  await expect(page.locator('.payload-toast-item.toast-error, .Toastify__toast--error').first()).toBeVisible()
  await expect(modal).toBeHidden()
  await expect(page.locator('.status__value')).toHaveText('Changed')
  const draft = await (await cms.request.get(`/api/quotes/${id}?locale=zh&draft=true&depth=0`)).json()
  expect(draft.text).toBe('unfinished of A')
  await holder.close()
})

// The other five kinds of content keep Payload's own button. This replays its two requests.
const bilingual = [
  { slug: 'artworks', create: (image: number) => ({ dateValue: '1981', datePrecision: 'year', images: [image] }) },
  { slug: 'exhibitions', create: (image: number) => ({ startDate: '2020-01-01T00:00:00.000Z', poster: image, body: plainTextBody(['Preface.']) }) },
  { slug: 'articles', create: () => ({ type: 'news', body: textBody('S') }) },
  { slug: 'publications', create: (image: number) => ({ cover: image }) },
  { slug: 'biographyEvents', create: () => ({ dateValue: '1989-01', datePrecision: 'month', body: plainTextBody(['English body.']) }) },
] as const

for (const { slug, create } of bilingual) {
  for (const [draftIn, clickedIn] of [['en', 'zh'], ['zh', 'en'], ['en', 'en']] as const) {
    test(`${slug}: Payload's button with a ${draftIn} draft, clicked on the ${clickedIn} page, still leaves what visitors read as it was`, async ({ cms, baseURL }) => {
      const image = await cms.upload(`${slug}.webp`, slug)
      const visitor = await playwrightRequest.newContext({ baseURL })
      const id = await cms.create(slug, { title: 'Public English', slug: `revert-${slug}-${draftIn}-${clickedIn}`.toLowerCase(), ...create(image) }, '?draft=true&locale=en')
      await cms.update(`/api/${slug}/${id}?draft=true&locale=zh`, { title: '公开中文', ...(slug === 'articles' && { body: textBody('摘') }), ...(slug === 'exhibitions' && { body: plainTextBody(['前言。']) }), ...(slug === 'biographyEvents' && { body: plainTextBody(['中文正文。']) }) })
      await cms.update(`/api/${slug}/${id}?locale=en&publishAllLocales=true`, { _status: 'published' })
      const read = async (locale: string) => (await (await visitor.get(`/api/${slug}/${id}?locale=${locale}&depth=0`)).json()).title
      await cms.update(`/api/${slug}/${id}?draft=true&locale=${draftIn}`, { title: `Unfinished ${draftIn}` })
      const url = `/api/${slug}/${id}?locale=${clickedIn}&fallback-locale=null&depth=0`
      const body = await (await cms.request.get(url)).json()
      const clicked = await cms.request.patch(url, { headers: cms.headers, data: body })
      expect(clicked.ok(), await clicked.text()).toBeTruthy()
      expect({ en: await read('en'), zh: await read('zh') }).toEqual({ en: 'Public English', zh: '公开中文' })
      await visitor.dispose()
    })
  }
}

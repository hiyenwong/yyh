import { expect, request, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// The publish dialog of a record edited in both languages: it must not publish what the editor has not seen,
// and it must say so when the connection fails. The texts are asserted in both admin languages.
const changedNotice = /This entry was changed after you opened the page|这条内容在你打开页面后有了新的修改/
const beforePublishing = /review the changes before publishing|看过之后再发布/
const beforeTakingDown = /review the changes before taking it down|看过之后再下线/
const unsavedNotice = /Reloading discards your unsaved changes|刷新会丢掉你还没保存的内容/
const lostWhilePublishing = /The connection was lost, so it is not certain whether this was published\. Reload the page to check the status\.|网络中断，不能确定是否已发布。请刷新页面查看状态。/
const lostWhileTakingDown = /The connection was lost, so it is not certain whether this was taken down\. Reload the page to check the status\.|网络中断，不能确定是否已下线。请刷新页面查看状态。/

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}
const publishButton = (page: Page) => page.getByRole('button', { name: /^(Publish…|发布…)$/ })
const open = async (page: Page, id: number) => {
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await expect(page.locator('#field-title')).toBeVisible()
  await page.waitForLoadState('networkidle')
}
const statusBar = (page: Page) => page.getByRole('group', { name: /Language status|语言状态/ })
// What a visitor reads: a request with no sign-in, which cannot see drafts.
const publicTitle = async (page: Page, id: number, locale: 'en' | 'zh') => {
  const visitor = await request.newContext({ baseURL: new URL(page.url()).origin })
  try {
    return (await (await visitor.get(`/api/articles/${id}?locale=${locale}&depth=0`)).json()).title
  } finally {
    await visitor.dispose()
  }
}

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
})

const both = (cms: { publish: (collection: string, data: Record<string, unknown>, titleZh: string) => Promise<number> }, title: string) =>
  cms.publish('articles', { title, summary: 'Excerpt.', publishedAt: '2081-01-01' }, `${title}中文`)

test.describe('a draft saved by someone else after the page was opened', () => {
  test('is not saved over, and is not published, from a page with unsaved text', async ({ cms, page }) => {
    const id = await both(cms, 'Check Unsaved')
    await open(page, id)
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '别人写的标题' })
    await page.locator('#field-_other_summary').fill('My own English summary')
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(changedNotice)
    await expect(dialog).toContainText(beforePublishing)
    await expect(dialog).toContainText(unsavedNotice)
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await page.screenshot({ path: 'test-results/publish-changed-unsaved.png' })
    // Nothing was saved: the draft of the other editor is still the newest, and the public text is as before.
    const draft = await (await page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`)).json()
    expect(draft.title.zh).toBe('别人写的标题')
    expect(draft.summary.en).toBe('Excerpt.')
    expect(await publicTitle(page, id, 'zh')).toBe('Check Unsaved中文')
  })

  test('asks to reload without the warning about text when nothing was typed', async ({ cms, page }) => {
    const id = await both(cms, 'Check Clean')
    await open(page, id)
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '别人写的标题' })
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(changedNotice)
    await expect(dialog).toContainText(beforePublishing)
    await expect(dialog).not.toContainText(unsavedNotice)
    await page.screenshot({ path: 'test-results/publish-changed.png' })
    await dialog.getByRole('button', { name: /^(Reload the page|刷新页面)$/ }).click()
    await expect(page.locator('#field-title')).toHaveValue('别人写的标题')
    await publishButton(page).click()
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^(Chinese|中文)/ })).toBeChecked()
  })

  test('is checked again when the publication is confirmed, because it can be saved while the dialog is open', async ({ cms, page }) => {
    const id = await both(cms, 'Check Confirm')
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '先存的标题' })
    await open(page, id)
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('checkbox', { name: /^(Chinese|中文)/ })).toBeChecked()
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '开窗后别人存的标题' })
    await dialog.getByRole('button', { name: /^(Publish Chinese|发布中文)$/ }).click()
    await expect(page.getByRole('dialog')).toContainText(beforePublishing)
    expect(await publicTitle(page, id, 'zh')).toBe('Check Confirm中文')
  })

  test('is checked before a language is taken down, and the language stays public', async ({ cms, page }) => {
    const id = await both(cms, 'Check Down')
    await open(page, id)
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /^(Take down English…|下线英文…)$/ }).click()
    await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: 'Written while the dialog was open' })
    await new Promise((resolve) => setTimeout(resolve, 600)) // the confirmation ignores clicks for half a second
    await dialog.getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ }).click()
    await expect(page.getByRole('dialog')).toContainText(changedNotice)
    await expect(page.getByRole('dialog')).toContainText(beforeTakingDown)
    await page.screenshot({ path: 'test-results/publish-changed-take-down.png' })
    expect(await publicTitle(page, id, 'en')).toBe('Check Down')
  })

  test('is never confused with what this page saved, published or took down itself', async ({ cms, page }) => {
    const id = await both(cms, 'Check Own')
    await open(page, id)
    // A save of its own.
    await page.locator('#field-_other_title').fill('Check Own Saved')
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
    await expect(page.getByText(/Draft saved successfully|草稿保存成功/)).toBeVisible()
    await page.locator('#field-_other_summary').fill('Saved English summary')
    await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
    await expect.poll(async () => (await (await page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`)).json()).summary.en).toBe('Saved English summary')
    // Publishes both languages in one go, which is two publications.
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('checkbox', { name: /^(English|英文)/ })).toBeChecked()
    await dialog.getByRole('checkbox', { name: /^(Chinese|中文)/ }).check()
    await dialog.getByRole('button', { name: /^(Publish Chinese and English|发布中文和英文)$/ }).click()
    await expect(statusBar(page)).not.toContainText(/newer draft|有新草稿/)
    // Takes one language down, and publishes again, with no request to reload.
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Take down English…|下线英文…)$/ }).click()
    await new Promise((resolve) => setTimeout(resolve, 600)) // the confirmation ignores clicks for half a second
    await page.getByRole('dialog').getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ }).click()
    await expect(statusBar(page)).toContainText(/English (original|translation) not published|英文 (原文|译文) 未发布/)
    await page.getByRole('dialog').getByRole('button', { name: /^(Cancel|取消)$/ }).click().catch(() => undefined)
    await page.locator('#field-title').fill('Check Own Chinese Again')
    await publishButton(page).click()
    await expect(page.getByRole('dialog')).not.toContainText(changedNotice)
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^(Chinese|中文)/ })).toBeVisible()
  })
})

test.describe('a connection that is lost while publishing or taking down', () => {
  const aborts = (locale: 'en' | 'zh', kind: 'publish' | 'draft') => (url: URL, request?: unknown) => {
    void request
    return url.pathname.startsWith('/api/articles/') && !url.pathname.endsWith('/languages') && url.searchParams.get('locale') === locale
      && (kind === 'publish' ? url.searchParams.has('publishSpecificLocale') : !url.searchParams.has('publishSpecificLocale') && !url.searchParams.has('draft'))
  }

  test('says which language was published and which may not be, and reads the status again', async ({ cms, page }) => {
    // Chinese is the original, so it is published first.
    const id = await cms.create('articles', { title: '断网两种', summary: '摘录。', publishedAt: '2081-01-01' }, '?draft=true&locale=zh')
    await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: 'Offline Both', summary: 'Excerpt.' })
    await open(page, id)
    await page.route(aborts('en', 'publish'), (route) => route.abort('connectionfailed'))
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: /^(Chinese|中文)/ }).check()
    await dialog.getByRole('checkbox', { name: /^(English|英文)/ }).check()
    await dialog.getByRole('button', { name: /^(Publish Chinese and English|发布中文和英文)$/ }).click()
    const message = page.getByText(lostWhilePublishing)
    await expect(message).toBeVisible()
    await expect(message).toContainText(/(English|英文)/)
    await expect(message).toContainText(/Published: Chinese|已发布：中文/)
    await page.screenshot({ path: 'test-results/publish-offline.png' })
    await expect(statusBar(page)).toContainText(/Chinese (original|translation) published|中文 (原文|译文) 已发布/)
    expect(await publicTitle(page, id, 'zh')).toBe('断网两种')
  })

  test('says that a lost connection leaves a publication uncertain when nothing was published before it', async ({ cms, page }) => {
    const id = await both(cms, 'Offline One')
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '断网一种' })
    await open(page, id)
    await page.route(aborts('zh', 'publish'), (route) => route.abort('connectionfailed'))
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Publish Chinese|发布中文)$/ }).click()
    await expect(page.getByText(lostWhilePublishing)).toBeVisible()
    expect(await publicTitle(page, id, 'zh')).toBe('Offline One中文')
  })

  test('says that a lost connection leaves a take-down uncertain', async ({ cms, page }) => {
    const id = await both(cms, 'Offline Down')
    await open(page, id)
    await page.route(aborts('en', 'draft'), (route) => route.abort('connectionfailed'))
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /^(Take down English…|下线英文…)$/ }).click()
    await new Promise((resolve) => setTimeout(resolve, 600)) // the confirmation ignores clicks for half a second
    await dialog.getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ }).click()
    const message = page.getByText(lostWhileTakingDown)
    await expect(message).toBeVisible()
    await page.screenshot({ path: 'test-results/take-down-offline.png' })
    expect(await publicTitle(page, id, 'en')).toBe('Offline Down')
  })
})

test.describe('taking a language down asks for a confirmation that a double click cannot give', () => {
  const takeDownButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^(Take down English…|下线英文…)$/ })
  const confirm = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ })
  const keep = (page: Page) => page.getByRole('dialog').getByRole('button', { name: /^(Keep it public|保持公开)$/ })

  test('a double click does not take the language down', async ({ cms, page }) => {
    const id = await both(cms, 'Down Double')
    await open(page, id)
    await publishButton(page).click()
    await takeDownButton(page).dblclick()
    await page.waitForTimeout(400)
    expect(await publicTitle(page, id, 'en')).toBe('Down Double')
    await expect(takeDownButton(page)).toBeVisible()
  })

  test('the keep button is where the first button was, and has the focus', async ({ cms, page }) => {
    const id = await both(cms, 'Down Focus')
    await open(page, id)
    await publishButton(page).click()
    const first = await takeDownButton(page).boundingBox()
    await takeDownButton(page).click()
    await expect(keep(page)).toBeFocused()
    const kept = await keep(page).boundingBox()
    expect(Math.abs((kept?.x ?? 0) - (first?.x ?? 99))).toBeLessThan(2)
    expect(Math.abs((kept?.y ?? 0) - (first?.y ?? 99))).toBeLessThan(2)
    await expect(confirm(page)).toBeVisible()
    await page.screenshot({ path: 'test-results/take-down-confirm.png' })
  })

  test('two presses of Enter do not take it down', async ({ cms, page }) => {
    const id = await both(cms, 'Down Enter')
    await open(page, id)
    await publishButton(page).click()
    await takeDownButton(page).focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(400)
    expect(await publicTitle(page, id, 'en')).toBe('Down Enter')
  })

  test('cancelling, or Escape, clears the confirmation for the next time the window opens', async ({ cms, page }) => {
    const id = await both(cms, 'Down Reset')
    await open(page, id)
    for (const close of ['cancel', 'escape'] as const) {
      await publishButton(page).click()
      await takeDownButton(page).click()
      await expect(confirm(page)).toBeVisible()
      if (close === 'cancel') await page.getByRole('dialog').getByRole('button', { name: /^(Cancel|取消)$/ }).click()
      else await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await publishButton(page).click()
      await expect(takeDownButton(page)).toBeVisible()
      await expect(confirm(page)).toHaveCount(0)
      await page.keyboard.press('Escape')
    }
    expect(await publicTitle(page, id, 'en')).toBe('Down Reset')
  })
})

test('the notice about a newer draft keeps unsaved text safe from a press of Enter', async ({ cms, page }) => {
  const id = await both(cms, 'Check Focus')
  await open(page, id)
  await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '别人写的标题' })
  await page.locator('#field-_other_summary').fill('My own English summary')
  await publishButton(page).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(changedNotice)
  await expect(dialog.getByRole('button', { name: /^(Cancel|取消)$/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('#field-_other_summary')).toHaveValue('My own English summary')
})

// A draft saved by someone else while this page's own request is under way was not seen by this page.
test.describe('a draft saved by someone else while this page publishes or takes down', () => {
  const isPublication = (url: URL) => url.pathname.startsWith('/api/articles/') && url.searchParams.get('locale') === 'zh' && url.searchParams.has('publishSpecificLocale')
  const isTakeDown = (url: URL) => url.pathname.startsWith('/api/articles/') && !url.pathname.endsWith('/languages') && url.searchParams.get('locale') === 'en'
    && !url.searchParams.has('publishSpecificLocale') && !url.searchParams.has('draft')

  test('is still new to the page after a publication that went through', async ({ cms, page }) => {
    const id = await both(cms, 'During Publish')
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '先存的标题' })
    await open(page, id)
    await page.route(isPublication, async (route) => {
      const response = await route.fetch()
      await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '请求途中别人存的标题' })
      await route.fulfill({ response })
    })
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Publish Chinese|发布中文)$/ }).click()
    await expect.poll(() => publicTitle(page, id, 'zh')).toBe('先存的标题')
    await page.unroute(isPublication)
    await page.waitForTimeout(500)
    await publishButton(page).click()
    await expect(page.getByRole('dialog')).toContainText(changedNotice)
  })

  test('is still new to the page after a publication whose answer never came', async ({ cms, page }) => {
    const id = await both(cms, 'During Lost')
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '先存的标题' })
    await open(page, id)
    await page.route(isPublication, async (route) => {
      await route.fetch()
      await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '请求途中别人存的标题' })
      await route.abort('connectionfailed')
    })
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Publish Chinese|发布中文)$/ }).click()
    await expect(page.getByText(lostWhilePublishing)).toBeVisible()
    await page.unroute(isPublication)
    await publishButton(page).click()
    await expect(page.getByRole('dialog')).toContainText(changedNotice)
  })

  const publishBoth = async (page: Page) => {
    await publishButton(page).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: /^(Chinese|中文)/ }).check()
    await dialog.getByRole('checkbox', { name: /^(English|英文)/ }).check()
    await dialog.getByRole('button', { name: /^(Publish Chinese and English|发布中文和英文)$/ }).click()
  }
  const bothDrafts = async (cms: Parameters<typeof both>[0] & { update: (path: string, data: Record<string, unknown>) => Promise<void> }, title: string) => {
    const id = await both(cms, title)
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: `${title}草稿` })
    await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: `${title} draft` })
    return id
  }

  // The original language of a record made in English is English, so it is published first.
  const isFirstPublication = (url: URL) => url.pathname.startsWith('/api/articles/') && url.searchParams.get('locale') === 'en' && url.searchParams.has('publishSpecificLocale')
  test('starts the notice with what was published and what was not, when it stops between two languages', async ({ cms, page }) => {
    const id = await bothDrafts(cms, 'Between Two')
    await open(page, id)
    await page.route(isFirstPublication, async (route) => {
      const response = await route.fetch()
      await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '两次发布之间写的' })
      await route.fulfill({ response })
    })
    await publishBoth(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(/English was published\. Chinese was not\.|英文已发布，中文没有发布。/)
    await expect(dialog).toContainText(changedNotice)
    expect(await publicTitle(page, id, 'zh')).toBe('Between Two中文')
  })

  test('does not call an unreadable status a change by someone else', async ({ cms, page }) => {
    const id = await bothDrafts(cms, 'Unreadable')
    await open(page, id)
    let hasPublished = false
    await page.route(isFirstPublication, async (route) => {
      const response = await route.fetch()
      hasPublished = true
      await route.fulfill({ response })
    })
    await page.route((url) => url.pathname.endsWith('/languages'), (route) => hasPublished ? route.abort('connectionfailed') : route.continue())
    await publishBoth(page)
    await expect(page.getByText(/The publication status could not be loaded|无法读取发布状态/).first()).toBeVisible()
    await expect(page.getByText(/English was published\. Chinese was not\.|英文已发布，中文没有发布。/).first()).toBeVisible()
    await expect(page.getByRole('dialog').filter({ hasText: changedNotice })).toHaveCount(0)
    expect(await publicTitle(page, id, 'zh')).toBe('Unreadable中文')
  })

  test('is still new to the page after a take-down', async ({ cms, page }) => {
    const id = await both(cms, 'During Down')
    await open(page, id)
    await page.route(isTakeDown, async (route) => {
      const response = await route.fetch()
      await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '请求途中别人存的标题' })
      await route.fulfill({ response })
    })
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Take down English…|下线英文…)$/ }).click()
    await new Promise((resolve) => setTimeout(resolve, 600)) // the confirmation ignores clicks for half a second
    await page.getByRole('dialog').getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ }).click()
    await expect.poll(() => publicTitle(page, id, 'en')).toBeFalsy().catch(() => undefined)
    await page.unroute(isTakeDown)
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape').catch(() => undefined)
    await publishButton(page).click()
    await expect(page.getByRole('dialog')).toContainText(changedNotice)
  })
})

// A gateway that answers 502, 503 or 504 says nothing about what the server did: it may have finished.
test.describe('an answer that does not say what the server did', () => {
  const isPublication = (url: URL) => url.pathname.startsWith('/api/articles/') && url.searchParams.get('locale') === 'zh' && url.searchParams.has('publishSpecificLocale')
  const isTakeDown = (url: URL) => url.pathname.startsWith('/api/articles/') && !url.pathname.endsWith('/languages') && url.searchParams.get('locale') === 'en'
    && !url.searchParams.has('publishSpecificLocale') && !url.searchParams.has('draft')
  const answers = [
    { status: 502, body: '<html>Bad Gateway</html>' }, { status: 503, body: '' }, { status: 504, body: 'Gateway Timeout' }, { status: 500, body: '' },
  ]
  for (const { status, body } of answers) {
    test(`a ${status} after a publication is reported as uncertain, though it went through`, async ({ cms, page }) => {
      const id = await both(cms, `Gateway P${status}`)
      await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: `网关发布${status}` })
      await open(page, id)
      await page.route(isPublication, async (route) => { await route.fetch(); await route.fulfill({ status, contentType: 'text/html', body }) })
      await publishButton(page).click()
      await page.getByRole('dialog').getByRole('button', { name: /^(Publish Chinese|发布中文)$/ }).click()
      await expect(page.getByText(lostWhilePublishing)).toBeVisible()
      await expect(page.getByText(/was not published|没有发布：/)).toHaveCount(0)
      expect(await publicTitle(page, id, 'zh')).toBe(`网关发布${status}`)
    })
    test(`a ${status} after a take-down is reported as uncertain, though it went through`, async ({ cms, page }) => {
      const id = await both(cms, `Gateway D${status}`)
      await open(page, id)
      await page.route(isTakeDown, async (route) => { await route.fetch(); await route.fulfill({ status, contentType: 'text/html', body }) })
      await publishButton(page).click()
      await page.getByRole('dialog').getByRole('button', { name: /^(Take down English…|下线英文…)$/ }).click()
      await new Promise((resolve) => setTimeout(resolve, 600)) // the confirmation ignores clicks for half a second
      await page.getByRole('dialog').getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ }).click()
      await expect(page.getByText(lostWhileTakingDown)).toBeVisible()
      await expect(page.getByText(/could not be taken down|没有下线成功/)).toHaveCount(0)
    })
  }

  test('a 500 that carries an error from Payload is still reported as a refusal', async ({ cms, page }) => {
    const id = await both(cms, 'Gateway Refused')
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '被拒绝' })
    await open(page, id)
    await page.route(isPublication, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'Something broke on the server.' }] }) }))
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Publish Chinese|发布中文)$/ }).click()
    await expect(page.getByText(/Something broke on the server/)).toBeVisible()
    await expect(page.getByText(lostWhilePublishing)).toHaveCount(0)
  })
})

// "Keep it public" is narrower than the button it replaces, so the second click of a double click can land
// on whatever sits to its right. Wherever on the button the first click falls, the language stays public.
test.describe('a double click anywhere on the take-down button', () => {
  for (const ui of ['en', 'zh'] as const) {
    for (const share of [0.05, 0.5, 0.8, 0.9, 0.97]) {
      test(`${ui}: at ${Math.round(share * 100)}% of its width does not take the language down`, async ({ cms, page, baseURL }) => {
        await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
        const id = await both(cms, `Double ${ui}${Math.round(share * 100)}`)
        await open(page, id)
        await publishButton(page).click()
        const button = page.getByRole('dialog').getByRole('button', { name: /^(Take down English…|下线英文…)$/ })
        const box = await button.boundingBox()
        await button.dblclick({ position: { x: (box?.width ?? 100) * share, y: (box?.height ?? 20) / 2 }, delay: 30 })
        await page.waitForTimeout(700)
        expect(await publicTitle(page, id, 'en')).toBe(`Double ${ui}${Math.round(share * 100)}`)
        // The confirmation is out of the way of the button that opened it.
        const confirm = page.getByRole('dialog').getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ })
        if (await confirm.count()) {
          const [keepBox, after] = [await page.getByRole('dialog').getByRole('button', { name: /^(Keep it public|保持公开)$/ }).boundingBox(), await confirm.boundingBox()]
          expect((after?.y ?? 0) >= (keepBox?.y ?? 0) + (keepBox?.height ?? 0)).toBe(true)
          expect(box && keepBox && Math.abs(keepBox.y - box.y) < 2).toBe(true)
        }
      })
    }
  }

  test('a click that follows the confirmation within half a second is ignored', async ({ cms, page }) => {
    const id = await both(cms, 'Quick Confirm')
    await open(page, id)
    await publishButton(page).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Take down English…|下线英文…)$/ }).click()
    const confirm = page.getByRole('dialog').getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ })
    await confirm.click()
    await page.waitForTimeout(700)
    expect(await publicTitle(page, id, 'en')).toBe('Quick Confirm')
    await confirm.click()
    await expect(page.getByRole('dialog').getByRole('button', { name: /^(Take down English…|下线英文…)$/ })).toHaveCount(0)
  })
})

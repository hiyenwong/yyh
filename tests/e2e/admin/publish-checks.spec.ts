import { expect, type Page } from '@playwright/test'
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
const publicTitle = async (page: Page, id: number, locale: 'en' | 'zh') => (await (await page.request.get(`/api/articles/${id}?locale=${locale}&depth=0`)).json()).title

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
    await dialog.getByRole('button', { name: /^(Confirm: take down English|确认下线英文)$/ }).click()
    const message = page.getByText(lostWhileTakingDown)
    await expect(message).toBeVisible()
    await page.screenshot({ path: 'test-results/take-down-offline.png' })
    expect(await publicTitle(page, id, 'en')).toBe('Offline Down')
  })
})

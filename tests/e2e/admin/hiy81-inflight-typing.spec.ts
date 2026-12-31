import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// HIY-81: text typed into the rich text while its save request is still in flight stays on
// screen but leaves the form, so it saves nowhere and nothing says so. This spec reproduces
// the loss instead of working around it (contrast tests/e2e/admin/save-twice.spec.ts, which
// waits for the answer before typing), so its assertions describe the wanted behaviour.

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}

const saveDraft = (page: Page) => page.getByRole('button', { name: 'Save Draft', exact: true })
const chineseBody = (page: Page) => page.locator('.language-pair--of-body .row__fields > *').nth(0).locator('[contenteditable="true"]').first()

// Holds every save answer back so text can be typed while a save is known to be in flight.
function delaySaves(page: Page, ms: number) {
  return page.route(/\/api\/articles\b.*$/, async (route) => {
    if (route.request().method() === 'PATCH') {
      await new Promise((resolve) => setTimeout(resolve, ms))
    }
    await route.continue()
  })
}

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
})

test('a save after typing during a pending save carries that text (HIY-81)', async ({ cms, page }) => {
  const id = await cms.create('articles', { title: '保存中打字', summary: '摘', publishedAt: '2081-01-01' }, '?draft=true&locale=zh')
  await delaySaves(page, 2_000)
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  const editor = chineseBody(page)

  // The save's answer can only carry what was sent, not what is typed while it flies.
  await editor.click()
  await page.keyboard.type('飞行中打的字')
  await saveDraft(page).click()
  await editor.click()
  await page.keyboard.type('第二句')
  await expect(editor).toContainText('第二句')
  await expect(page.getByText('Draft saved successfully.')).toBeVisible()

  // Wanted: the text is still part of the form, so the next save writes it.
  await expect(saveDraft(page)).toBeEnabled()
  await saveDraft(page).click()
  await expect(page.getByText('Draft saved successfully.').last()).toBeVisible()
  await expect.poll(async () => {
    const doc = await (await page.request.get(`/api/articles/${id}?locale=zh&draft=true&depth=0`)).json()
    return JSON.stringify(doc.body)
  }).toContain('第二句')
})

test('text typed during a pending save is not silently dropped on reload (HIY-81)', async ({ cms, page }) => {
  const id = await cms.create('articles', { title: '首存打字', body: richBody('初稿'), summary: '摘', publishedAt: '2081-01-01' }, '?draft=true&locale=zh')
  await delaySaves(page, 2_000)
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  const editor = chineseBody(page)

  // Nothing else changed, but the answer is held: type while the first save flies.
  await editor.click()
  await page.keyboard.type('补充段落')
  await saveDraft(page).click()
  await editor.click()
  await page.keyboard.type('补充一句')
  await expect(editor).toContainText('补充一句')
  await expect(page.getByText('Draft saved successfully.')).toBeVisible()

  // The editor still shows both additions; the next save writes them, and then they survive a reload.
  await expect(saveDraft(page)).toBeEnabled()
  await saveDraft(page).click()
  await expect(page.getByText('Draft saved successfully.').last()).toBeVisible()
  await expect.poll(async () => {
    const doc = await (await page.request.get(`/api/articles/${id}?locale=zh&draft=true&depth=0`)).json()
    return JSON.stringify(doc.body)
  }).toContain('补充一句')
  await page.reload()
  await expect(editor).toContainText('初稿补充段落补充一句')
})

function richBody(text: string) {
  return {
    root: {
      type: 'root', version: 1, direction: null, format: '', indent: 0,
      children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'text', version: 1, format: '', detail: 0, mode: 'normal', style: '', text, formatList: [] }] }],
    },
  }
}

import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// HIY-81 comparison case: on a surface where Payload's autosave and the manual save-draft button
// exist side by side, text typed into the rich text while a save is in flight must behave the
// same on both paths — it stays in the form, the form stays "modified", and the next save (of
// either kind) writes it. "Carried on the next save" is the semantic for both.

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'sandbox-editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}

const saveDraft = (page: Page) => page.getByRole('button', { name: 'Save Draft', exact: true })
const noteEditor = (page: Page) => page.locator('.rich-text-lexical [contenteditable="true"]').first()

// Holds every save answer back so text can be typed while a save is known to be in flight.
// Setting `hold` to 0 releases everything still in flight, instead of unrouting mid-request.
function delaySaves(page: Page, ms: number) {
  const hold = { ms }
  const routing = page.route(/\/api\/autosaveSandbox\b.*$/, async (route) => {
    if (route.request().method() === 'PATCH' && hold.ms > 0) {
      await new Promise((resolve) => setTimeout(resolve, hold.ms))
    }
    await route.continue()
  })
  return { routing, hold }
}

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
})

test('autosave and the manual save-draft button carry in-flight text the same way (HIY-81)', async ({ baseURL, page }) => {
  const created = await page.request.post('/api/autosaveSandbox?draft=true&locale=zh', {
    headers: { Origin: baseURL ?? '' },
    data: { title: '并存', note: richBody('初稿') },
  })
  expect(created.ok(), await created.text()).toBeTruthy()
  const { doc: { id } } = await created.json()
  const { hold } = delaySaves(page, 2_000)
  // First navigation under next dev compiles the route on demand and can exceed the 10s action default.
  await page.goto(`/admin/collections/autosaveSandbox/${id}?locale=zh`, { timeout: 30_000 })
  await page.waitForLoadState('networkidle')
  const editor = noteEditor(page)

  // Autosave path: type, let autosave fire, type more while its request flies.
  await editor.click()
  await page.keyboard.type('自动一句')
  const autosaveInFlight = page.waitForRequest((request) => request.method() === 'PATCH' && request.url().includes('autosave=true'))
  await autosaveInFlight
  await editor.click()
  await page.keyboard.type('自动二句')
  await expect(editor).toContainText('自动二句')
  await expect(page.getByText('Last saved')).toBeVisible()

  // Autosave answered like autosave always has: the in-flight text survived, the form stays
  // modified, so the manual save-draft button is available to carry it.
  await expect(saveDraft(page)).toBeEnabled()

  // Manual path on the same page: the same behaviour as the two in-flight cases on articles.
  await editor.click()
  await page.keyboard.type('手动一句')
  await expect(editor).toContainText('手动一句')
  await saveDraft(page).click()
  await editor.click()
  await page.keyboard.type('手动二句')
  await expect(editor).toContainText('手动二句')
  await expect(page.getByText('Draft saved successfully.').last()).toBeVisible()

  // The manual answer kept the in-flight text too, so the form still carries it.
  await expect(saveDraft(page)).toBeEnabled()

  // Let any queued autosave settle, then one ordinary save converges form and server.
  await page.waitForLoadState('networkidle')
  hold.ms = 0
  await saveDraft(page).click()
  await expect(page.getByText('Draft saved successfully.').last()).toBeVisible()
  await expect.poll(async () => {
    const doc = await (await page.request.get(`/api/autosaveSandbox/${id}?locale=zh&draft=true&depth=0`)).json()
    return JSON.stringify(doc.note)
  }).toContain('自动一句')
  await expect.poll(async () => {
    const doc = await (await page.request.get(`/api/autosaveSandbox/${id}?locale=zh&draft=true&depth=0`)).json()
    return JSON.stringify(doc.note)
  }).toContain('自动二句')
  await expect.poll(async () => {
    const doc = await (await page.request.get(`/api/autosaveSandbox/${id}?locale=zh&draft=true&depth=0`)).json()
    return JSON.stringify(doc.note)
  }).toContain('手动二句')
})

function richBody(text: string) {
  return {
    root: {
      type: 'root', version: 1, direction: null, format: '', indent: 0,
      children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'text', version: 1, format: '', detail: 0, mode: 'normal', style: '', text, formatList: [] }] }],
    },
  }
}

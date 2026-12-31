import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// HIY-81 × HIY-48 composition on the Users save button (RetrySaveButton): the HIY-48 retry
// wrapper (a refused save keeps the form dirty so it can be retried) must compose with the
// HIY-81 keeping-changes submit (the save answer merges like autosave), neither overwriting
// the other. Users is the post-HIY-48 surface that carries this button for real 403s.

async function signIn(page: Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'admin@example.test', password: process.env.E2E_ADMIN_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}

const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true })
const emailField = (page: Page) => page.locator('#field-email')

// Creating a user needs the admin: only admins may read or write users (HIY-48), so the real
// refused-save path on this collection is modeled the same way as the HIY-48 preflight specs —
// the real form submits against an explicit refused HTTP response. The API requests carry an
// Origin header: the same-origin cookie auth strategy refuses cookie-less cross-origin POSTs.
async function createUser(page: Page, baseURL: string, email: string) {
  const headers = { Origin: baseURL }
  const existing = await page.request.get(`/api/users?where[email][equals]=${encodeURIComponent(email)}&limit=1`, { headers })
  const { docs } = await existing.json()
  if (docs.length > 0) return docs[0].id as number
  const response = await page.request.post('/api/users', { headers, data: { email, password: 'compose-password-123', role: 'editor' } })
  expect(response.ok(), await response.text()).toBeTruthy()
  return (await response.json()).doc.id as number
}

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(10_000)
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
})

test('Users refused save (403) keeps the text and stays retryable, then saves for real (HIY-81×HIY-48)', async ({ page, baseURL }) => {
  const changed = `retry-changed-${Date.now().toString(36)}@example.test`
  const id = await createUser(page, baseURL ?? '', `retry-${Date.now().toString(36)}@example.test`)
  await page.goto(`/admin/collections/users/${id}`)
  await page.waitForLoadState('networkidle')
  const email = emailField(page)
  await email.fill(changed)
  await expect(save(page)).toBeEnabled()

  // Refuse the real PATCH with the status Users answers when permission is missing.
  await page.route(`**/api/users/${id}*`, async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'You are not allowed to perform this action.' }] }) })
    } else await route.continue()
  })
  const refused = page.waitForResponse((response) => response.url().includes(`/api/users/${id}`) && response.status() === 403)
  await save(page).click()
  await refused
  await expect(page.getByText('You are not allowed to perform this action.')).toBeVisible()

  // HIY-48 retry semantics: the value survives the refusal and the form is dirty again.
  await expect(email).toHaveValue(changed)
  await expect(save(page)).toBeEnabled({ timeout: 5_000 })

  // HIY-81 keeping-changes semantics do not interfere: with the route released the same save succeeds.
  await page.unroute(`**/api/users/${id}*`)
  const saved = page.waitForResponse((response) => response.url().includes(`/api/users/${id}`) && response.request().method() === 'PATCH' && response.ok())
  await save(page).click()
  await saved
  await expect(save(page)).toBeDisabled()
  const doc = await (await page.request.get(`/api/users/${id}`)).json()
  expect(doc.email).toBe(changed)
})

test('Users in-flight input around a pending save stays consistent (HIY-81×HIY-48)', async ({ page, baseURL }) => {
  const suffix = Date.now().toString(36)
  const filled = `flight-filled-${suffix}@example.test`
  const carried = `flight-carried-${suffix}@example.test`
  const id = await createUser(page, baseURL ?? '', `flight-${suffix}@example.test`)
  const { hold } = delaySaves(page, 2_000)
  await page.goto(`/admin/collections/users/${id}`)
  await page.waitForLoadState('networkidle')
  const email = emailField(page)
  await email.fill(filled)
  await expect(save(page)).toBeEnabled()

  await save(page).click()
  const inFlight = page.waitForResponse((response) => response.url().includes(`/api/users/${id}`) && response.request().method() === 'PATCH' && response.status() === 200)
  // Plain inputs are disabled while the form processes, which is what protects them in real
  // use. Re-enabling the input stands in for the CDP/assistive-technology path the RCA probed,
  // where text typed during the flight can reach the form; the composed button must keep it.
  await emailField(page).evaluate((element) => {
    const input = element as HTMLInputElement
    input.disabled = false
    input.focus()
  })
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(carried)
  await inFlight

  // HIY-81 keeping-changes semantics through the composed button: the in-flight text survived
  // the merge, the form stays modified, and the same button carries it on the next save.
  await expect(email).toHaveValue(carried)
  await expect(save(page)).toBeEnabled()
  hold.ms = 0
  const saved = page.waitForResponse((response) => response.url().includes(`/api/users/${id}`) && response.request().method() === 'PATCH' && response.ok())
  await save(page).click()
  await saved
  await expect(save(page)).toBeDisabled()
  const doc = await (await page.request.get(`/api/users/${id}`)).json()
  expect(doc.email).toBe(carried)
  await page.reload()
  await expect(emailField(page)).toHaveValue(carried)
})

function delaySaves(page: Page, ms: number) {
  const hold = { ms }
  const routing = page.route(/\/api\/users\b.*$/, async (route) => {
    if (route.request().method() === 'PATCH' && hold.ms > 0) {
      await new Promise((resolve) => setTimeout(resolve, hold.ms))
    }
    await route.continue()
  })
  return { routing, hold }
}

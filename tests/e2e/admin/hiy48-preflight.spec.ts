import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

for (const status of [403, 423, 500]) {
  test(`HIY-48 preflight 6 (${status}): refused immediate save preserves text and permits retry`, async ({ page }, testInfo) => {
    test.setTimeout(180_000)
    await page.goto('/admin/login')
    await page.getByLabel('Email').fill('editor@example.test')
    await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
    await page.getByRole('button', { name: 'Login', exact: true }).click()
    await expect(page).toHaveURL(/\/admin\/?$/)
    await page.goto('/admin/globals/aboutPage?locale=zh')
    const title = page.locator('#field-title')
    await expect(title).toBeVisible({ timeout: 60_000 })
    await page.waitForLoadState('networkidle')
    await title.fill(`HIY-48 ${status} unsaved text must survive rejection`)
    const save = page.getByRole('button', { name: 'Save and make public', exact: true })
    await expect(save).toBeEnabled()
    // Exercise Payload's actual form against an explicit refused HTTP response.
    // Route interception models permission revocation without changing application code.
    await page.route('**/api/globals/aboutPage*', async (route) => {
      if (['POST', 'PATCH'].includes(route.request().method())) {
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'HIY-48 preflight: permission revoked' }] }) })
      } else await route.continue()
    })
    const refused = page.waitForResponse((response) => response.url().includes('/api/globals/aboutPage') && response.status() === status)
    await save.click()
    await refused
    await expect(page.getByText('HIY-48 preflight: permission revoked')).toBeVisible()
    await expect(title).toHaveValue(`HIY-48 ${status} unsaved text must survive rejection`)
    await page.screenshot({ path: testInfo.outputPath('refused-save.png'), fullPage: true })
    await expect(save).toBeEnabled({ timeout: 5000 })
    await page.unroute('**/api/globals/aboutPage*')
    const saved = page.waitForResponse((response) => response.url().includes('/api/globals/aboutPage') && response.request().method() === 'POST')
    await save.click()
    expect((await saved).ok()).toBeTruthy()
    await expect(save).toBeDisabled()
  })

  test(`HIY-48 preflight 6 (${status}): refused publication preserves text and permits retry`, async ({ cms, page }, testInfo) => {
    test.setTimeout(120_000)
    const id = await cms.create('quotes', { text: 'Before publishing' }, '?draft=true&locale=zh')
    const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
    expect(login.ok()).toBeTruthy()
    await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
    await page.waitForLoadState('networkidle')
    const text = page.locator('#field-text')
    await text.fill('HIY-48 publication text survives')
    const publish = page.locator('#action-save')
    await expect(publish).toBeEnabled()
    await page.route(`**/api/quotes/${id}?*`, async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'HIY-48 publication refused' }] }) })
      } else await route.continue()
    })
    await publish.click()
    await expect(page.getByText('HIY-48 publication refused')).toBeVisible()
    await expect(text).toHaveValue('HIY-48 publication text survives')
    await expect(publish).toBeEnabled()
    await page.screenshot({ path: testInfo.outputPath('refused-publication.png'), fullPage: true })
    await page.unroute(`**/api/quotes/${id}?*`)
    const saved = page.waitForResponse((response) => response.url().includes(`/api/quotes/${id}`) && response.request().method() === 'PATCH')
    await publish.click()
    expect((await saved).ok()).toBeTruthy()
    await expect(publish).toBeDisabled()
  })
}

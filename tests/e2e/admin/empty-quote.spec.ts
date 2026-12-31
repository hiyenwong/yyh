import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

for (const ui of ['en', 'zh']) test(`HIY-77 empty quote validation in ${ui} on the live server`, async ({ cms, page, baseURL }) => {
  expect((await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })).ok()).toBeTruthy()
  await page.context().addCookies([{ name: 'payload-lng', value: ui, url: baseURL! }])
  await page.goto('/admin/collections/quotes/create?locale=zh')
  await page.getByLabel(/Interface language|界面语言/).selectOption(ui)
  await expect.poll(async () => (await page.context().cookies()).find(cookie => cookie.name === 'payload-lng')?.value).toBe(ui)
  await page.locator('#action-save').click()
  await expect(page.getByText(ui === 'zh' ? '发布前请至少填写一种语言的引文。' : 'Enter the quote in at least one language before publishing.', { exact: true })).toBeVisible()
  await expect(page.getByText(/^(Not Found|未找到)$/)).toHaveCount(0)
  // Either language alone is sufficient; drafts remain allowed to have no text.
  for (const language of ['en', 'zh']) {
    const created = await cms.request.post(`/api/quotes?locale=${language}`, { headers: cms.headers, data: { text: `HIY77 ${language}`, _status: 'published' } })
    expect(created.status(), await created.text()).toBe(201)
    const id = (await created.json()).doc.id
    const existing = await cms.request.patch(`/api/quotes/${id}?locale=${language}`, { headers: cms.headers, data: { author: 'Updated author', _status: 'published' } })
    expect(existing.status(), await existing.text()).toBe(200)
  }
  const draft = await cms.request.post('/api/quotes?locale=zh&draft=true', { headers: cms.headers, data: { text: '', _status: 'draft' } })
  expect(draft.status(), await draft.text()).toBe(201)
})

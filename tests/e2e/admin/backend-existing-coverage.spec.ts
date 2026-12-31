import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

test('HIY-82 editing the same quote page after publishing Chinese', async ({ cms, page }) => {
  const id = await cms.create('quotes', { text: '公开中文', _other_text: 'Public English', _status: 'published' }, '?locale=zh')
  await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: '中文草稿' })
  expect((await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })).ok()).toBeTruthy()
  await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await page.locator('#action-save-popup button').first().click()
  await page.locator('#publish-zh').click()
  await expect.poll(async () => (await (await cms.request.get(`/api/quotes/${id}?locale=zh`)).json()).text).toBe('中文草稿')
  await page.locator('#field-text').fill('发布后继续输入')
  await expect(page.getByText(/updated by another user|其他用户更新/)).toHaveCount(0)
  await page.getByRole('button', { name: /^(Save Draft|保存草稿)$/ }).click()
  await expect.poll(async () => (await (await cms.request.get(`/api/quotes/${id}?locale=zh&draft=true`)).json()).text).toBe('发布后继续输入')
  await expect(page.getByText(/updated by another user|其他用户更新/)).toHaveCount(0)
})

for (const role of ['admin', 'editor']) test(`HIY-72 ${role} selects and saves a body relationship`, async ({ cms, page }) => {
  const suffix = Date.now()
  const target = await cms.create('artworks', { title: `HIY72 target ${suffix}` }, '?locale=zh&draft=true')
  const id = await cms.create('articles', { title: `HIY72 article ${suffix}` }, '?locale=zh&draft=true')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  expect((await page.request.post('/api/users/login', { data: { email: `${role}@example.test`, password: process.env[role === 'admin' ? 'E2E_ADMIN_PASSWORD' : 'E2E_EDITOR_PASSWORD'] } })).ok()).toBeTruthy()
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
  await page.locator('[contenteditable=true]').first().click()
  await page.keyboard.type('/relationship')
  await page.getByText('Relationship', { exact: true }).last().click()
  await page.locator('tr', { hasText: `HIY72 target ${suffix}` }).getByRole('button').first().click()
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
  await expect.poll(async () => {
    const doc = await (await cms.request.get(`/api/articles/${id}?locale=zh&draft=true&depth=0`)).json()
    return JSON.stringify(doc.body)
  }).toContain(`"value":${target}`)
  expect(errors).toEqual([])
})

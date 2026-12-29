import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

test('creates a text draft in the admin form and finds it in the collection list', async ({ cms, page }) => {
  // The list shows the Chinese titles, the language the editors work in.
  await cms.create('articles', { title: 'Other admin draft' }, '?draft=true&locale=zh')
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('editor@example.test')
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  await page.goto('/admin/collections/articles')
  await page.getByRole('link', { name: 'Create new Article' }).click()
  // The page opens in Chinese, the language the form holds.
  await expect(page.locator('#field-title')).toBeVisible()
  await page.waitForLoadState('networkidle')
  // Chinese and English are filled in side by side.
  await page.locator('#field-title').fill('Admin form draft proof')
  await page.locator('#field-_other_title').fill('Admin form English proof')
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/collections\/articles\/\d+/)
  // The list follows ?locale, and the text is written in Chinese.
  await page.goto('/admin/collections/articles?locale=zh')
  const otherDraft = page.getByRole('link', { name: 'Other admin draft', exact: true })
  await expect(otherDraft).toBeVisible()
  await page.goto('/admin/collections/articles?locale=zh&search=Admin+form+draft+proof')
  await expect(page.getByRole('link', { name: 'Admin form draft proof' })).toBeVisible()
  // The list shows the English title beside the Chinese one.
  await expect(page.getByText('Admin form English proof')).toBeVisible()
  await expect(otherDraft).toHaveCount(0)
  const result = await page.request.get('/api/search?q=Admin+form+draft+proof')
  expect(await result.json()).toMatchObject({ totalDocs: 0 })
})

test('keeps a title changed in the admin form when it is published straight away', async ({ cms, page }) => {
  const id = await cms.publish('articles', { title: 'Before the edit' }, '修改前')
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('editor@example.test')
  await page.getByLabel('Password').fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.locator('#field-title').fill('修改后')
  await page.getByRole('button', { name: 'Publish…' }).click()
  // Both languages are public and the form changed, so both are chosen. Only Chinese is wanted.
  await page.getByRole('checkbox', { name: /^English/ }).uncheck()
  await page.getByRole('dialog').getByRole('button', { name: 'Publish Chinese', exact: true }).click()
  await expect.poll(async () => (await (await page.request.get(`/api/articles/${id}?locale=zh`)).json()).title).toBe('修改后')
})

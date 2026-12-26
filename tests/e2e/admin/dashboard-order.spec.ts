import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

// Admin feedback A01: works, taxonomy, exhibitions, articles, publications, life events, media.
const collectionOrder = ['作品', '分类词条', '展览', '文章', '出版物', '生平事件', '媒体']

test('lists the dashboard collections and the sidebar in the order the studio asked for', async ({ page }) => {
  await page.goto('/admin/login')
  await page.getByRole('combobox', { name: 'Interface language' }).selectOption('zh')
  await page.getByLabel('电子邮件').fill('editor@example.test')
  await page.getByLabel('密码', { exact: true }).fill(process.env.E2E_EDITOR_PASSWORD ?? '')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)

  const labels = await page.locator('a[aria-label^="显示所有 "]').evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')?.replace('显示所有 ', '')))
  expect(labels.filter((label) => collectionOrder.includes(label ?? ''))).toEqual(collectionOrder)

  const sidebar = await page.getByRole('navigation').getByRole('link').allInnerTexts()
  expect(sidebar.filter((text) => collectionOrder.includes(text))).toEqual(collectionOrder)
})

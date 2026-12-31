import { expect } from '@playwright/test'
import { test } from './archive-fixtures'
import { nextMfaFactor } from './mfa-helpers'

test('opens the Chinese login for a browser with a Chinese language preference', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, locale: 'zh-CN' })
  try {
    const page = await context.newPage()
    await page.goto('/admin/login')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh')
    await expect(page.getByRole('button', { name: '继续验证', exact: true })).toBeVisible()
  } finally {
    await context.close()
  }
})

test('switches the admin interface without changing the document language', async ({ cms, page }) => {
  const id = await cms.publish('articles', { title: 'Bilingual interface example' }, '双语界面示例')
  const factor = await nextMfaFactor('editor')
  await page.goto('/admin/login')
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Interface language' }).selectOption('zh')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh')
  await expect(page.getByRole('combobox', { name: '界面语言' })).toHaveValue('zh')
  await page.locator('#mfa-email').fill(factor.email)
  await page.locator('#mfa-password').fill(factor.password)
  await page.getByRole('button', { name: '继续验证', exact: true }).click()
  await expect(page.locator('#mfa-code')).toBeVisible()
  if (factor.mode === 'recovery') await page.getByRole('tab').nth(1).click()
  await page.locator('#mfa-code').fill(factor.code)
  await page.getByRole('button', { name: '验证并进入后台', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
  await expect(page.getByRole('navigation').getByRole('link', { name: '生平事件', exact: true })).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('link', { name: '首页设置', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '查看官网', exact: true })).toHaveAttribute('href', '/zh')

  const articleURL = `/admin/collections/articles/${id}?locale=zh`
  await page.goto(articleURL)
  await expect(page.locator('#field-title')).toHaveValue('双语界面示例')
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible()

  const invalidDate = await page.request.post('/api/artworks?locale=en&draft=true', {
    headers: cms.headers,
    data: { title: 'Invalid date example', dateValue: '2026-02-31', datePrecision: 'day' },
  })
  expect(invalidDate.status()).toBe(400)
  expect(await invalidDate.json()).toMatchObject({
    errors: [{ data: { errors: [{ path: 'dateValue', message: '请输入与所选精度相符的有效日期。' }] } }],
  })

  await page.getByRole('combobox', { name: '界面语言' }).selectOption('en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('#field-title')).toHaveValue('双语界面示例')
  await expect(page).toHaveURL(/\?locale=zh$/)
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Interface language' })).toHaveValue('en')
  await expect(page.getByRole('link', { name: 'View Website', exact: true })).toHaveAttribute('href', '/en')
  // There is no English page of its own: the English text sits next to the Chinese.
  await page.goto(`/admin/collections/articles/${id}?locale=en`)
  await expect(page).toHaveURL(/\?locale=zh$/)
  await expect(page.locator('#field-_other_title')).toHaveValue('Bilingual interface example')
})

import { expect } from '@playwright/test'
import { test, textBody } from './archive-fixtures'

// HIY-63 A16：摘要并入正文。表单只剩一个图文正文栏（摘要退役、搜索文字与正文备份列不显示），
// 发布条件是正文必填（双语各自校验），搜索文字列随保存由正文自动维护。
const statusBar = (page: import('@playwright/test').Page) => page.getByRole('group', { name: /Language status|语言状态/ })

async function signIn(page: import('@playwright/test').Page) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
}

test('the article form shows one rich text body and no summary or system columns', async ({ cms, page }) => {
  page.setDefaultTimeout(10_000)
  const id = await cms.create('articles', { title: 'A16 Form', body: textBody('正文内容。') }, '?draft=true&locale=zh')
  await signIn(page)
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await expect(page.locator('#field-title')).toBeVisible()
  await expect(page.locator('.language-pair--of-body')).toBeVisible()
  // 摘要已退役（NoField 且不再生成并排副本），系统列也不在表单里。
  await expect(page.locator('#field-summary')).toHaveCount(0)
  await expect(page.locator('.language-pair--of-summary')).toHaveCount(0)
  await expect(page.locator('#field-searchText')).toHaveCount(0)
  await expect(page.locator('#field-bodyBackup')).toHaveCount(0)
})

test('publishing asks for the body in each language, and the search column follows the body', async ({ cms, page, request, baseURL }) => {
  page.setDefaultTimeout(10_000)
  await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: String(baseURL) }])
  // 门径：只有标题的文章，状态栏点名「正文」，发布对话框里中文不可选。
  const gate = await cms.create('articles', { title: 'A16 Gate' }, '?draft=true&locale=zh')
  await cms.update(`/api/articles/${gate}?draft=true&locale=en`, { title: 'A16 Gate English' })
  await signIn(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/admin/collections/articles/${gate}?locale=zh`)
  await expect(statusBar(page).getByRole('button', { name: /正文|Body|body/ }).first()).toBeVisible()
  await page.locator('#action-save').click()
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^中文/ })).toBeDisabled()
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()

  // 搜索文字列 = 正文纯文字（中英一列），随保存维护。
  const id = await cms.create('articles', { title: 'A16 Search' }, '?draft=true&locale=zh')
  await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { body: textBody('中文正文。') })
  await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: 'A16 Search English', body: textBody('English body.') })
  const saved = await (await page.request.get(`/api/articles/${id}?locale=all&draft=true&depth=0`)).json()
  expect(saved.searchText).toBe('English body.\n中文正文。')
  // 发布两种语言，正文必填不再拦；公开页与搜索都能按正文找到。
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await page.locator('#action-save').click()
  await page.getByRole('dialog').getByRole('checkbox', { name: /^中文/ }).check()
  await page.getByRole('dialog').getByRole('checkbox', { name: /^英文/ }).check()
  await page.getByRole('dialog').getByRole('button', { name: /发布中文和英文|Publish Chinese and English/ }).click()
  await expect(statusBar(page)).toContainText(/中文 (原文|译文) 已发布/)
  expect((await request.get(`/zh/articles/${saved.slug}`)).status()).toBe(200)
  const found = await (await request.get(`/api/search?locale=zh&q=${encodeURIComponent('中文正文')}`)).json()
  expect(found.docs).toMatchObject([{ title: 'A16 Search' }])
  // 清空英文正文后发布英文被拒：双语各自校验。
  await cms.update(`/api/articles/${id}?draft=true&locale=en`, { body: textBody('') })
  const refused = await page.request.patch(`/api/articles/${id}?locale=en`, { headers: { Origin: String(new URL(page.url()).origin) }, data: { _status: 'published' } })
  expect(refused.status()).toBe(400)
})

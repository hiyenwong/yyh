import { expect, test } from '@playwright/test'
import { previewScope, signPreview } from '../../../src/lib/content/preview'

// HIY-91: only English is public, but the admin still opens Chinese drafts. Run with: pnpm test:e2e:admin:single
const bilingual = (process.env.PUBLIC_LOCALES ?? '').split(',').includes('zh')
test.skip(bilingual, 'single-language group')

test('@single-language the Chinese draft preview is not redirected while the public site is English only', async ({ page, baseURL }) => {
  const headers = { Origin: baseURL ?? 'http://127.0.0.1:3101' }
  const login = await page.request.post('/api/users/login', {
    data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD },
  })
  expect(login.ok()).toBeTruthy()
  const { user } = await login.json()
  const draft = await page.request.post('/api/artworks?draft=true&locale=zh', {
    headers, data: { title: '单语预览测试', summary: '中文草稿摘要' },
  })
  expect(draft.status(), await draft.text()).toBe(201)
  const { doc } = await draft.json()
  const token = signPreview(process.env.PREVIEW_SECRET ?? '', previewScope('zh', 'artworks', doc.id, user.id))
  const response = await page.goto(`/zh/preview/artworks/${doc.id}?token=${token}`)
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).pathname).toBe(`/zh/preview/artworks/${doc.id}`)
  await expect(page.getByRole('heading', { name: '单语预览测试' })).toBeVisible()
  await expect(page.getByText('草稿预览')).toBeVisible()
  // The same address without the preview segment goes to the English site.
  const published = await page.request.get(`/zh/works/anything?x=1`, { maxRedirects: 0 })
  expect(published.status()).toBe(307)
  expect(published.headers().location).toMatch(/\/en\/works\/anything\?x=1$/)
})

import { expect, test } from '@playwright/test'
import { textBody } from './archive-fixtures'
import { roleUserId, signInPageWithMfaSession } from './mfa-helpers'
import { previewScope, signPreview } from '../../../src/lib/content/preview'

test('only the signed-in editor can open a signed draft preview', async ({ page, baseURL }) => {
  const headers = { Origin: String(baseURL) }
  await signInPageWithMfaSession(page, 'editor', String(baseURL))
  const user = { id: roleUserId('editor') }
  const draft = await page.request.post('/api/artworks?draft=true&locale=en', {
    headers, data: { title: 'Private preview test', body: textBody('English only body') },
  })
  expect(draft.status(), await draft.text()).toBe(201)
  const { doc } = await draft.json()
  const token = signPreview(process.env.PREVIEW_SECRET ?? '', previewScope('en', 'artworks', doc.id, user.id))
  const path = `/en/preview/artworks/${doc.id}`
  expect((await page.goto(`${path}?token=invalid`))?.status()).toBe(404)
  const preview = await page.goto(`${path}?token=${token}`)
  expect(preview?.headers()['cache-control']).toContain('no-store')
  expect(preview?.headers()['referrer-policy']).toBe('no-referrer')
  expect(preview?.headers()['x-robots-tag']).toBe('noindex, nofollow')
  await expect(page.getByRole('heading', { name: 'Private preview test' })).toBeVisible()
  await expect(page.getByText('English only body')).toBeVisible()
  expect((await page.goto(`/zh/preview/artworks/${doc.id}?token=${token}`))?.status()).toBe(404)
  // Shows what the Chinese page would show, without the English text in its empty fields.
  const chinese = signPreview(process.env.PREVIEW_SECRET ?? '', previewScope('zh', 'artworks', doc.id, user.id))
  expect((await page.goto(`/zh/preview/artworks/${doc.id}?token=${chinese}`))?.status()).toBe(200)
  await expect(page.getByText('草稿预览')).toBeVisible()
  await expect(page.getByText('English only body')).toHaveCount(0)
  await page.context().clearCookies()
  expect((await page.goto(`${path}?token=${token}`))?.status()).toBe(404)
})

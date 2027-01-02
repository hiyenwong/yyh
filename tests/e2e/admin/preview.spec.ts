import { expect, test } from '@playwright/test'
import { textBody } from './archive-fixtures'
import { roleUserId, signInPageWithMfaSession } from './mfa-helpers'
import { previewScope, signPreview } from '../../../src/lib/content/preview'

test('publication draft preview counts merged summary text once and keeps summary as fallback without a body (A18)', async ({ page, baseURL }) => {
  const headers = { Origin: String(baseURL) }
  await signInPageWithMfaSession(page, 'editor', String(baseURL))
  const user = { id: roleUserId('editor') }
  const secret = process.env.PREVIEW_SECRET ?? ''

  // Merged state: the summary text also opens the body, so the preview must render it only once.
  const merged = await page.request.post('/api/publications?draft=true&locale=en', {
    headers, data: { title: 'Publication preview merge', summary: 'MERGED_SUMMARY_TOKEN', body: textBody('MERGED_SUMMARY_TOKEN continues in the body') },
  })
  expect(merged.status(), await merged.text()).toBe(201)
  const mergedDoc = (await merged.json()).doc
  const mergedPath = `/en/preview/publications/${mergedDoc.id}?token=${signPreview(secret, previewScope('en', 'publications', mergedDoc.id, user.id))}`
  expect((await page.goto(mergedPath))?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Publication preview merge' })).toBeVisible()
  await expect(page.getByText('MERGED_SUMMARY_TOKEN continues in the body')).toHaveCount(1)
  await expect(page.getByText('MERGED_SUMMARY_TOKEN', { exact: true })).toHaveCount(0)

  // No body: the summary stays as the standalone lede.
  const summaryOnly = await page.request.post('/api/publications?draft=true&locale=en', {
    headers, data: { title: 'Publication preview summary only', summary: 'SUMMARY_ONLY_TOKEN' },
  })
  expect(summaryOnly.status(), await summaryOnly.text()).toBe(201)
  const summaryDoc = (await summaryOnly.json()).doc
  const summaryPath = `/en/preview/publications/${summaryDoc.id}?token=${signPreview(secret, previewScope('en', 'publications', summaryDoc.id, user.id))}`
  expect((await page.goto(summaryPath))?.status()).toBe(200)
  await expect(page.getByText('SUMMARY_ONLY_TOKEN')).toHaveCount(1)
})

test('exhibition draft preview never renders the retired summary, like the published page (HIY-129)', async ({ page, baseURL }) => {
  const headers = { Origin: String(baseURL) }
  await signInPageWithMfaSession(page, 'editor', String(baseURL))
  const user = { id: roleUserId('editor') }
  const secret = process.env.PREVIEW_SECRET ?? ''
  const open = async (data: Record<string, unknown>) => {
    const response = await page.request.post('/api/exhibitions?draft=true&locale=en', { headers, data })
    expect(response.status(), await response.text()).toBe(201)
    const { doc } = await response.json()
    // The field is retired from the form but still stored: make sure the draft really holds one.
    expect(doc.summary).toBe(data.summary)
    const token = signPreview(secret, previewScope('en', 'exhibitions', doc.id, user.id))
    expect((await page.goto(`/en/preview/exhibitions/${doc.id}?token=${token}`))?.status()).toBe(200)
    await expect(page.getByRole('heading', { name: String(data.title) })).toBeVisible()
  }

  await open({ title: 'Exhibition preview with preface', summary: 'RETIRED_SUMMARY_TOKEN', body: textBody('PREFACE_TOKEN') })
  await expect(page.getByText('PREFACE_TOKEN')).toHaveCount(1)
  await expect(page.getByText('RETIRED_SUMMARY_TOKEN')).toHaveCount(0)

  await open({ title: 'Exhibition preview without preface', summary: 'RETIRED_ONLY_TOKEN' })
  await expect(page.getByText('RETIRED_ONLY_TOKEN')).toHaveCount(0)
})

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

import { expect, test } from '@playwright/test'
import sharp from 'sharp'

test('publishing makes bilingual catalogue content visible without exposing the next draft', async ({ page, request, baseURL }) => {
  const headers = { Origin: baseURL ?? 'http://127.0.0.1:3101' }
  const login = await request.post('/api/users/login', {
    data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD },
  })
  expect(login.ok()).toBeTruthy()
  const buffer = await sharp({ create: { width: 800, height: 520, channels: 3, background: '#77776c' } }).png().toBuffer()
  const upload = await request.post('/api/media', {
    headers,
    multipart: {
      file: { name: 'publication-artwork.png', mimeType: 'image/png', buffer },
      _payload: JSON.stringify({ alt: 'Test artwork', credit: 'Test studio', copyright: 'Test studio' }),
    },
  })
  expect(upload.status(), await upload.text()).toBe(201)
  const { doc: image } = await upload.json()
  const draft = await request.post('/api/artworks?draft=true&locale=en', {
    headers,
    data: { title: 'Archive publication check', dateValue: '1989', datePrecision: 'year', images: [image.id] },
  })
  expect(draft.status(), await draft.text()).toBe(201)
  const { doc: work } = await draft.json()
  expect((await page.goto('/en/works/archive-publication-check'))?.status()).toBe(404)
  const endpoint = `/api/artworks/${work.id}`
  expect((await request.patch(endpoint + '?draft=true&locale=zh', {
    headers, data: { title: '档案发布验证' },
  })).ok()).toBeTruthy()
  const published = await request.patch(endpoint + '?locale=en&publishAllLocales=true', { headers, data: { _status: 'published' } })
  expect(published.ok(), await published.text()).toBeTruthy()
  const home = await request.post('/api/globals/homePage?locale=en', {
    headers, data: { introduction: 'Updated from the CMS', featuredArtwork: work.id, _status: 'published' },
  })
  expect(home.ok(), await home.text()).toBeTruthy()
  await page.goto('/en')
  await expect(page.getByText('Updated from the CMS').first()).toBeVisible()
  await expect(page.getByRole('link', { name: /Archive publication check/ }).first()).toBeVisible()
  const homeDraft = await request.post('/api/globals/homePage?locale=en&draft=true', {
    headers, data: { introduction: 'Home page still in draft', _status: 'draft' },
  })
  expect(homeDraft.ok(), await homeDraft.text()).toBeTruthy()
  await page.reload()
  await expect(page.getByText('Updated from the CMS').first()).toBeVisible()
  for (const query of ['', '&draft=true']) {
    const visitor = await page.request.get(`/api/globals/homePage?locale=en${query}`)
    expect(await visitor.text()).not.toContain('Home page still in draft')
  }
  await page.goto('/zh/works/archive-publication-check')
  await expect(page.getByRole('heading', { name: '档案发布验证' })).toBeVisible()
  await page.goto('/en/works/archive-publication-check')
  await expect(page.getByRole('heading', { name: 'Archive publication check' })).toBeVisible()
  const imageOnSite = page.getByRole('img', { name: 'Test artwork' })
  await expect.poll(() => imageOnSite.evaluate((element) => element instanceof HTMLImageElement && element.naturalWidth))
    .toBeGreaterThan(0)
  const nextDraft = await request.patch(endpoint + '?draft=true&locale=en', {
    headers, data: { title: 'Unpublished title change' },
  })
  expect(nextDraft.ok(), await nextDraft.text()).toBeTruthy()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Archive publication check' })).toBeVisible()
  const sitemap = await page.request.get('/sitemap.xml')
  expect(await sitemap.text()).toContain('/en/works/archive-publication-check')
  expect((await page.request.get('/api/prototype-image/circle')).status()).toBe(404)
})

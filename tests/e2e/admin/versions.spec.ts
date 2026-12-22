import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

test('restores an older content version and removes deleted records from public pages and queries', async ({ cms, page, request }) => {
  const slug = 'version-control-proof'
  const detail = `/en/articles/${slug}`
  const data = { title: 'Version Control Proof', summary: 'Excerpt.', type: 'news', publishedAt: '2074-04-08' }
  const id = await cms.create('articles', data, '?draft=true&locale=en')
  const endpoint = `/api/articles/${id}`
  const versions = '/api/articles/versions'
  const search = '/api/search?locale=en&q=Version+Control'
  const timeline = '/api/timeline?from=2074&to=2074&types=article'
  expect((await request.get(endpoint)).status()).toBe(404)
  expect((await request.get(versions)).status()).toBe(403)
  expect(await (await request.get(search)).json()).toMatchObject({ totalDocs: 0 })
  expect(await (await request.get(timeline)).json()).toEqual([])
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain(detail)
  await cms.update(`${endpoint}?draft=true&locale=zh`, { title: '版本恢复验证', summary: '摘录。' })
  await cms.update(`${endpoint}?locale=en&publishAllLocales=true`, { _status: 'published' })

  const history = await cms.request.get(`${versions}?locale=en&where[parent][equals]=${id}`)
  expect(history.ok(), await history.text()).toBeTruthy()
  const { docs } = await history.json()
  const published = docs.find((entry: { version?: { _status?: string } }) => entry.version?._status === 'published')
  expect(published?.version).toMatchObject({ ...data, publishedAt: `${data.publishedAt}T00:00:00.000Z` })
  await cms.update(`${endpoint}?locale=en&draft=true`, { title: 'Version Control Revised' })
  await cms.update(`${endpoint}?locale=en`, { _status: 'published' })
  await page.goto(detail)
  await expect(page.getByRole('heading', { name: 'Version Control Revised' })).toBeVisible()

  const restored = await cms.request.post(`${versions}/${published.id}?locale=en`, { headers: cms.headers })
  expect(restored.ok(), await restored.text()).toBeTruthy()
  // Restoring creates a draft. The public page changes once an editor publishes it.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Version Control Revised' })).toBeVisible()
  await cms.update(`${endpoint}?locale=en`, { _status: 'published' })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Version Control Proof' })).toBeVisible()
  await page.goto(`/zh/articles/${slug}`)
  await expect(page.getByRole('heading', { name: '版本恢复验证' })).toBeVisible()
  expect(await (await request.get(timeline)).json()).toMatchObject([{ entries: [{ title: 'Version Control Proof', href: detail }] }])
  expect(await (await request.get('/sitemap.xml')).text()).toContain(detail)

  expect((await request.delete(endpoint)).status()).toBe(403)
  const deleted = await cms.request.delete(endpoint, { headers: cms.headers })
  expect(deleted.ok(), await deleted.text()).toBeTruthy()
  expect((await page.goto(detail))?.status()).toBe(404)
  expect(await (await request.get(search)).json()).toMatchObject({ totalDocs: 0 })
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain(detail)
})

test('bulk publishes selected content while leaving other records in draft', async ({ cms, request }) => {
  const selected = []
  for (const label of ['First', 'Second', 'Unselected']) {
    const id = await cms.create('articles', { title: `Bulk Proof ${label}`, summary: 'Excerpt.' }, '?draft=true&locale=en')
    await cms.update(`/api/articles/${id}?locale=zh&draft=true`, { title: `批量发布 ${label}` })
    if (label !== 'Unselected') selected.push(id)
  }
  const query = new URLSearchParams({ 'where[id][in]': selected.join(','), locale: 'en' })
  const response = await cms.request.patch(`/api/articles?${query}`, {
    headers: cms.headers, data: { _status: 'published' },
  })
  expect(response.ok(), await response.text()).toBeTruthy()
  expect(await response.json()).toMatchObject({ docs: [{ _status: 'published' }, { _status: 'published' }], errors: [] })
  const search = await request.get('/api/search?q=Bulk+Proof')
  expect(await search.json()).toMatchObject({
    totalDocs: 2, docs: [{ title: 'Bulk Proof First' }, { title: 'Bulk Proof Second' }],
  })
})

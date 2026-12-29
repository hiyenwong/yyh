import { expect } from '@playwright/test'
import { test, textBody } from './archive-fixtures'

test('restores an older content version and removes deleted records from public pages and queries', async ({ cms, page, request }) => {
  const slug = 'version-control-proof'
  const detail = `/en/articles/${slug}`
  const data = { title: 'Version Control Proof', body: textBody('Excerpt body.'), type: 'news', publishedAt: '2074-04-08' }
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
  await cms.update(`${endpoint}?draft=true&locale=zh`, { title: '版本恢复验证', body: textBody('正文。') })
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
    const id = await cms.create('articles', { title: `Bulk Proof ${label}`, body: textBody('Body.') }, '?draft=true&locale=en')
    await cms.update(`/api/articles/${id}?locale=zh&draft=true`, { title: `批量发布 ${label}`, body: textBody('正文。') })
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

// The compare page names a field by its plain name, with the language in front, and shows none of the form's helper copies.
for (const ui of ['en', 'zh'] as const) {
  test(`the compare page names an English change "en ${ui === 'en' ? 'Title' : '标题'}" with no helper rows (${ui})`, async ({ cms, page, baseURL }) => {
    page.setDefaultTimeout(10_000)
    await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
    await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
    await page.setViewportSize({ width: 1440, height: 1400 })
    const id = await cms.create('articles', { title: `Compare ${ui} one`, summary: 'Excerpt.', type: 'news' }, '?draft=true&locale=en')
    await cms.update(`/api/articles/${id}?draft=true&locale=zh`, { title: '比较一' })
    await cms.update(`/api/articles/${id}?draft=true&locale=en`, { title: `Compare ${ui} two` })
    const { docs } = await (await cms.request.get(`/api/articles/versions?where[parent][equals]=${id}&sort=-updatedAt&limit=1&locale=en`)).json()
    await page.goto(`/admin/collections/articles/${id}/versions/${docs[0].id}?locale=zh`)
    await page.waitForLoadState('networkidle')
    const view = page.locator('.view-version, main').first()
    const title = ui === 'en' ? 'Title' : '标题'
    await expect(view).toContainText(new RegExp(`en\\s*${title}(?!\\s*—)`))
    await view.getByText(/Modified only|仅显示修改/).first().click().catch(() => undefined)
    await page.waitForTimeout(500)
    const text = await view.innerText()
    expect(text).not.toMatch(/— (Chinese|English|中文|英文)/)
    expect(text).not.toMatch(/_base_|_other_/)
    await page.screenshot({ path: `/tmp/yyh-shots/5-compare-${ui}.png`, fullPage: true })
  })
}

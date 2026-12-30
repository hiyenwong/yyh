import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

test('HIY-69 distinguishes drafts, published content and substantive unpublished changes', async ({ cms, page }) => {
  const suffix = Date.now()
  const image = await cms.upload(`hiy69-${suffix}.webp`, 'HIY-69 poster')
  const draft = await cms.create('exhibitions', { title: `HIY69 draft ${suffix}` }, '?draft=true&locale=zh')
  const body = { root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'text', version: 1, text: 'Exhibition preface', format: 0, detail: 0, mode: 'normal', style: '' }] }] } }
  const published = await cms.create('exhibitions', { title: `HIY69 published ${suffix}`, poster: image, startDate: '2020-01-01', body }, '?draft=true&locale=zh')
  await cms.update(`/api/exhibitions/${published}?locale=zh&publishSpecificLocale=zh`, { _status: 'published' })
  // A new version and updatedAt alone are not content changes.
  await cms.update(`/api/exhibitions/${published}?locale=zh&draft=true`, { title: `HIY69 published ${suffix}` })
  expect((await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })).ok()).toBeTruthy()
  // Explicit columns isolate this check from another spec's saved column preferences.
  const columns = encodeURIComponent(JSON.stringify(['poster', 'title', '_other_title', 'exhibitionVenue', 'period', 'exhibitionStatus', 'publicationStatus']))
  const show = async (ui: string, width = 1440) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(`/admin/collections/exhibitions?locale=zh&columns=${columns}`)
    await page.getByLabel(/Interface language|界面语言/).selectOption(ui)
    await page.waitForLoadState('networkidle')
  }
  const row = (id: number) => page.locator(`tr:has(a[href*="/exhibitions/${id}"])`)
  for (const ui of ['en', 'zh']) {
    await show(ui)
    await expect(row(draft).locator('[data-publication-status]')).toHaveText(ui === 'zh' ? '草稿' : 'Draft')
    await expect(row(published).locator('[data-publication-status]')).toHaveText(ui === 'zh' ? '已发布' : 'Published')
    // HIY-62 on current main makes the time state independent of draft/publication status.
    await expect(row(published).locator('[data-exhibition-status]')).toHaveText(ui === 'zh' ? '展出中' : 'Now on')
  }
  await cms.update(`/api/exhibitions/${published}?locale=zh&draft=true`, { venue: 'New venue in draft' })
  for (const ui of ['en', 'zh']) {
    await show(ui, 390)
    await expect(row(published).locator('[data-unpublished-changes]')).toHaveText(ui === 'zh' ? '有未发布的修改' : 'Unpublished changes')
    await expect(row(draft).locator('[data-unpublished-changes]')).toHaveCount(0)
    const badge = row(published).locator('[data-publication-status]')
    expect(await badge.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
    await page.screenshot({ path: `test-results/backend-batch/hiy69-${ui}-390.png`, fullPage: true })
  }
})

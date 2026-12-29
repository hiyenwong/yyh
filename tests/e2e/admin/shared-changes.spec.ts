import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

type Ui = 'en' | 'zh'

async function openPublishWindow(page: Page, path: string, ui: Ui) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${path}?locale=zh`)
  await page.getByLabel(/界面语言|Interface language/).selectOption(ui)
  await page.waitForLoadState('networkidle')
  await page.locator('#action-save').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: ui === 'zh' ? /^中文/ : /^Chinese|^简体中文/ }).check()
  return dialog
}

// Shared values that are no plain text show the field name alone. Dates read like the date picker, options by their names,
// and only a value that was really cleared reads as not set.
for (const ui of ['en', 'zh'] as const) {
  test(`lists shared changes by kind in the ${ui} interface`, async ({ cms, page }) => {
    const first = await cms.upload('shared-plate-1.webp', 'First plate')
    const second = await cms.upload('shared-plate-2.webp', 'Second plate')
    const genre = await cms.create('taxonomyTerms', { kind: 'genre', slug: `shared-genre-${ui}`, name: 'Shared genre' }, '?locale=en')
    const id = await cms.publish('artworks', { title: `Shared kinds ${ui}`, images: [first], dateValue: '1985', datePrecision: 'year', height: 10 }, `共用类型${ui}`)
    await cms.update(`/api/artworks/${id}?locale=zh&draft=true`, {
      images: [second], genre: [genre], dateValue: '1985-05', datePrecision: 'month', height: null,
    })
    const dialog = await openPublishWindow(page, `/admin/collections/artworks/${id}`, ui)
    const items = dialog.getByRole('status').getByRole('listitem')
    const text = async (label: string) => (await items.filter({ hasText: label }).allTextContents())[0] ?? ''
    const names = ui === 'zh'
      ? { images: '作品图片', genre: '题材', precision: '日期精度', height: '高度', month: '精确到月', year: '精确到年', unset: '未填写', colon: '：' }
      : { images: 'Images', genre: 'Genre', precision: 'Date Precision', height: 'Height', month: 'Month', year: 'Year', unset: 'Not set', colon: ': ' }
    // Images and relations name the field only, with no old or new value after it.
    expect((await text(names.images)).trim()).toBe(names.images)
    expect((await text(names.genre)).trim()).toBe(names.genre)
    expect(await text(names.precision)).toBe(`${names.precision}${names.colon}${names.year} → ${names.month}`)
    expect(await text(names.height)).toBe(`${names.height}${names.colon}10 → ${names.unset}`)
  })
}

for (const ui of ['en', 'zh'] as const) {
  test(`lists a changed date like the date picker in the ${ui} interface`, async ({ cms, page }) => {
    const poster = await cms.upload('shared-poster.webp', 'Poster')
    const id = await cms.publish('exhibitions', { title: `Shared dates ${ui}`, startDate: '2073-01-01T12:00:00.000Z', poster }, `共用日期${ui}`)
    await cms.update(`/api/exhibitions/${id}?locale=zh&draft=true`, { startDate: '2073-02-03T12:00:00.000Z' })
    const dialog = await openPublishWindow(page, `/admin/collections/exhibitions/${id}`, ui)
    const label = ui === 'zh' ? '开始日期：' : 'Start Date: '
    await expect(dialog.getByRole('status').getByRole('listitem')).toHaveText([`${label}01/01/2073 → 02/03/2073`])
  })
}

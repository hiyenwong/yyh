import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// The first test that picks columns signs in as the administrator, whose list preferences the other specs do not use.
async function signIn(page: Page, role: 'admin' | 'editor' = 'editor') {
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill(`${role}@example.test`)
  await page.getByLabel('Password', { exact: true }).fill((role === 'admin' ? process.env.E2E_ADMIN_PASSWORD : process.env.E2E_EDITOR_PASSWORD) ?? '')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await expect(page).toHaveURL(/\/admin\/?$/)
}

// Clicks Save Draft and waits until the form has been saved and has taken the saved record back.
async function saveDraft(page: Page) {
  const save = page.getByRole('button', { name: 'Save Draft', exact: true })
  await expect(save).toBeEnabled()
  await Promise.all([page.waitForResponse((response) => response.request().method() === 'PATCH' && response.ok()), save.click()])
  await expect(save).toBeDisabled()
}

const row = (page: Page, title: string) => page.locator('table tbody tr', { hasText: title })
const columnsQuery = (names: string[]) => `columns=${encodeURIComponent(JSON.stringify(names))}`

test('an exhibition that is public with unpublished changes is listed as it is public', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('batch1-fixes-poster.webp', 'Fix poster')
  const changed = await cms.publish('exhibitions', { title: 'B1F Changed Show', startDate: '2020-01-01T00:00:00.000Z', endDate: '2020-02-01T00:00:00.000Z', poster: image }, 'B1F 改动')
  await cms.update(`/api/exhibitions/${changed}?draft=true&locale=en`, { endDate: '2099-01-01T00:00:00.000Z', _status: 'draft' })
  const withdrawn = await cms.publish('exhibitions', { title: 'B1F Withdrawn Show', startDate: '2020-01-01T00:00:00.000Z', endDate: '2099-01-01T00:00:00.000Z', poster: image }, 'B1F 撤下')
  await cms.update(`/api/exhibitions/${withdrawn}?locale=en&unpublishAllLocales=true`, { _status: 'draft' })
  await signIn(page)
  await page.goto('/admin/collections/exhibitions?limit=100')
  // Visitors still see the dates as published: the show is over, and the editor's later end date is not in force yet.
  await expect(row(page, 'B1F Changed Show')).toContainText('Ended')
  await expect(row(page, 'B1F Changed Show')).toContainText('2020-01-01 – 2020-02-01')
  await expect(row(page, 'B1F Changed Show')).not.toContainText('Draft')
  // Nothing of it is public any more.
  await expect(row(page, 'B1F Withdrawn Show')).toContainText('Draft')
})

test('an exhibition public in one language only, or whose published version was pruned, is listed as it is public', async ({ cms, page }) => {
  test.setTimeout(180_000)
  const image = await cms.upload('batch1-fixes-public.webp', 'Fix public')
  const dates = { startDate: '2020-01-01T00:00:00.000Z', endDate: '2020-02-01T00:00:00.000Z', poster: image }
  // Only the Chinese version is published; the list is read in English, where the record is a draft.
  const zhOnly = await cms.create('exhibitions', { title: 'B1F Chinese Only Show', ...dates }, '?draft=true&locale=en')
  await cms.update(`/api/exhibitions/${zhOnly}?draft=true&locale=zh`, { title: 'B1F 仅中文' })
  await cms.update(`/api/exhibitions/${zhOnly}?locale=zh`, { _status: 'published' })
  await cms.update(`/api/exhibitions/${zhOnly}?draft=true&locale=en`, { endDate: '2099-01-01T00:00:00.000Z', _status: 'draft' })
  // More drafts than the versions cap keeps, so the published version is no longer in the history.
  const pruned = await cms.publish('exhibitions', { title: 'B1F Pruned Show', ...dates }, 'B1F 裁剪')
  for (let day = 1; day <= 27; day++) {
    await cms.update(`/api/exhibitions/${pruned}?draft=true&locale=en`, { endDate: `2099-01-${String(day).padStart(2, '0')}T00:00:00.000Z`, _status: 'draft' })
  }
  await signIn(page)
  await page.goto('/admin/collections/exhibitions?limit=100')
  for (const title of ['B1F Chinese Only Show', 'B1F Pruned Show']) {
    await expect(row(page, title)).toContainText('Ended')
    await expect(row(page, title)).toContainText('2020-01-01 – 2020-02-01')
    await expect(row(page, title)).not.toContainText('Draft')
  }
})

test('a custom first column selects the row in a list drawer', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('batch1-fixes-drawer.webp', 'Fix drawer')
  await cms.publish('exhibitions', { title: 'B1F Drawer Show', startDate: '2020-01-01T00:00:00.000Z', endDate: '2099-01-01T00:00:00.000Z', poster: image }, 'B1F 抽屉')
  await signIn(page, 'admin')
  await page.goto(`/admin/collections/exhibitions?${columnsQuery(['period', 'title'])}&limit=100`)
  await expect(row(page, 'B1F Drawer Show').locator('a').first()).toBeVisible()
  await page.goto('/admin/collections/articles/create')
  await page.locator('.rich-text-lexical .editable, [contenteditable="true"]').first().click()
  await page.keyboard.type('/')
  await page.getByRole('option', { name: 'Relationship' }).click()
  const drawer = page.getByRole('dialog').last()
  await drawer.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'Exhibition', exact: true }).click()
  await expect(drawer.locator('table tbody tr', { hasText: 'B1F Drawer Show' })).toBeVisible()
  await drawer.locator('table tbody tr', { hasText: 'B1F Drawer Show' }).getByText('2020-01-01').click()
  await expect(page).toHaveURL(/articles\/create/)
  await expect(page.getByText('Leave without saving')).toHaveCount(0)
  await expect(drawer).toBeHidden()
})

test('a column made for the list still leads into the record when it comes first', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('batch1-fixes-first.webp', 'Fix first')
  const show = await cms.publish('exhibitions', { title: 'B1F First Column Show', startDate: '2020-01-01T00:00:00.000Z', endDate: '2099-01-01T00:00:00.000Z', poster: image }, 'B1F 首列')
  const work = await cms.publish('artworks', { title: 'B1F First Column Work', height: 10, width: 20, images: [image] }, 'B1F 首列作品')
  await signIn(page, 'admin')
  for (const [collection, id, title, columns] of [
    ['exhibitions', show, 'B1F First Column Show', ['period', 'title']],
    ['exhibitions', show, 'B1F First Column Show', ['exhibitionStatus', 'title']],
    ['artworks', work, 'B1F First Column Work', ['dimensions', 'title']],
  ] as const) {
    await page.goto(`/admin/collections/${collection}?${columnsQuery([...columns])}&limit=100`)
    const link = row(page, title).locator('a').first()
    await expect(link).toHaveAttribute('href', new RegExp(`/admin/collections/${collection}/${id}$`))
    await link.click()
    await expect(page).toHaveURL(new RegExp(`/admin/collections/${collection}/${id}`))
  }
})

test('a stored biography image can be removed from the form, and only then can the image be deleted', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('batch1-fixes-linked.webp', 'Fix linked')
  const event = await cms.publish('biographyEvents', { title: 'B1F Linked Event', dateValue: '1991', datePrecision: 'year', image, sortOrder: 4 }, 'B1F 关联事件')
  const bare = await cms.create('biographyEvents', { title: 'B1F Bare Event', dateValue: '1992', datePrecision: 'year' }, '?draft=true&locale=en')
  const remove = () => cms.request.delete(`/api/media/${image}`, { headers: cms.headers })
  expect((await remove()).status()).toBe(409)
  await signIn(page)

  await page.goto(`/admin/collections/biographyEvents/${bare}`)
  await expect(page.getByRole('textbox', { name: /^Title/ }).first()).toBeVisible()
  await expect(page.locator('[data-retired-image]')).toHaveCount(0)

  await page.goto(`/admin/collections/biographyEvents/${event}`)
  await expect(page.locator('[data-retired-image]')).toBeVisible()
  // Saving without touching it keeps the image.
  await page.getByRole('textbox', { name: /^Title/ }).first().fill('B1F Linked Event kept')
  await saveDraft(page)
  await expect.poll(async () => (await cms.request.get(`/api/biographyEvents/${event}?draft=true&locale=en`)).json())
    .toMatchObject({ title: 'B1F Linked Event kept', image: { id: image } })

  await page.getByRole('button', { name: 'Remove image' }).click()
  await expect(page.locator('[data-retired-image]')).toHaveCount(0)
  await saveDraft(page)
  await expect.poll(async () => (await cms.request.get(`/api/biographyEvents/${event}?draft=true&locale=en`)).json())
    .toMatchObject({ image: null, sortOrder: 4 })
  await page.reload()
  await expect(page.locator('[data-retired-image]')).toHaveCount(0)
  // The published record still links the image, as it is shown to visitors, until the removal is published.
  expect((await remove()).status()).toBe(409)
  await cms.update(`/api/biographyEvents/${event}?locale=en&publishAllLocales=true`, { _status: 'published' })
  expect((await remove()).status()).toBe(200)
})

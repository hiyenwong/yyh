import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { createMfaApiContext, enrollAndSignInNewUser, signInPageWithMfaSession } from './mfa-helpers'

async function selectRelationOption(fieldLocator: Locator, searchText: string, optionText: string) {
  await fieldLocator.scrollIntoViewIfNeeded()
  const input = fieldLocator.locator('input.rs__input')
  await input.click()
  await input.fill(searchText)
  const option = fieldLocator.locator('.rs__option', { hasText: optionText }).first()
  await expect(option).toBeVisible()
  await option.click()
  await expect(fieldLocator.locator('.rs__multi-value', { hasText: optionText })).toBeVisible()
}

async function assertNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test('create empty state, search/select multiple relations, persist, and maintain zero overflow on desktop & mobile', async ({ cms, page, baseURL }) => {
  test.setTimeout(90_000)
  const poster = await cms.upload('hiy118-e2e-poster.webp', 'HIY118 poster')
  const plate = await cms.upload('hiy118-e2e-plate.webp', 'HIY118 artwork plate')

  const ex1Zh = 'HIY118 深圳美术馆大型回顾展：友涵与余友涵的早期经验与晚期风格 2025'
  const ex2Zh = 'HIY118 抽象圆系列专题展 2024'
  const pub1Zh = 'HIY118 余友涵作品全集上海人民美术出版社精装图录'
  const pub2Zh = 'HIY118 早期风景研究图录'

  const ex1 = await cms.publish('exhibitions', { title: 'HIY118 Retrospective Shenzhen 2025', poster, startDate: '2025-03-14' }, ex1Zh)
  const ex2 = await cms.publish('exhibitions', { title: 'HIY118 Abstract Circle Survey 2024', poster, startDate: '2024-06-01' }, ex2Zh)
  const pub1 = await cms.publish('publications', { title: 'HIY118 Monograph Catalogue', publishedAt: '2025-04-01' }, pub1Zh)
  const pub2 = await cms.publish('publications', { title: 'HIY118 Early Landscape Studies', publishedAt: '2023-08-01' }, pub2Zh)

  await signInPageWithMfaSession(page, 'editor', baseURL!)
  await page.setViewportSize({ width: 1440, height: 1000 })

  // 1. Create artwork empty state (verify English and Chinese labels & descriptions).
  await page.goto('/admin/collections/artworks/create?locale=zh')
  await page.getByLabel(/界面语言|Interface language/).selectOption('en')
  await page.waitForLoadState('networkidle')

  const exField = page.locator('#field-relatedExhibitions')
  const pubField = page.locator('#field-relatedPublications')
  await expect(exField).toBeVisible()
  await expect(pubField).toBeVisible()
  await expect(exField.locator('.rs__multi-value')).toHaveCount(0)
  await expect(pubField.locator('.rs__multi-value')).toHaveCount(0)
  await expect(page.getByText('Related Exhibitions', { exact: true })).toBeVisible()
  await expect(page.getByText('Related Publications', { exact: true })).toBeVisible()
  await expect(page.getByText('Search exhibition title, venue, or year…')).toBeVisible()
  await expect(page.getByText('Search publication title, publisher, or year…')).toBeVisible()

  // 2. Fill title and search/select multiple exhibitions & publications via dropdown filtering.
  await page.locator('#field-title').fill('HIY118 E2E 作品')
  await selectRelationOption(exField, '深圳美术馆', ex1Zh)
  await selectRelationOption(exField, '抽象圆系列', ex2Zh)
  await selectRelationOption(pubField, '作品全集', pub1Zh)
  await selectRelationOption(pubField, '早期风景', pub2Zh)

  // Save draft and verify persistence via API and reload.
  await page.locator('#action-save-draft').click()
  await expect(page).toHaveURL(/\/admin\/collections\/artworks\/\d+/)
  const workId = Number(new URL(page.url()).pathname.split('/').pop())
  expect(workId).toBeGreaterThan(0)

  await expect.poll(async () => {
    const res = await cms.request.get(`/api/artworks/${workId}?draft=true&depth=0&locale=zh`)
    const doc = await res.json() as { relatedExhibitions?: number[]; relatedPublications?: number[] }
    return {
      exhibitions: doc.relatedExhibitions ?? [],
      publications: doc.relatedPublications ?? [],
    }
  }).toEqual({
    exhibitions: [ex1, ex2],
    publications: [pub1, pub2],
  })

  // Reload and confirm selected chips persist on desktop (1440px) with zero horizontal overflow.
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(exField.locator('.rs__multi-value')).toHaveCount(2)
  await expect(pubField.locator('.rs__multi-value')).toHaveCount(2)
  await assertNoHorizontalOverflow(page)

  // Switch interface language to Chinese and confirm localized labels & descriptions.
  await page.getByLabel(/界面语言|Interface language/).selectOption('zh')
  await page.waitForLoadState('networkidle')
  await expect(page.getByText('相关展览', { exact: true })).toBeVisible()
  await expect(page.getByText('相关出版物', { exact: true })).toBeVisible()

  // 3. Mobile (390px): zero horizontal overflow, readable chips and dropdown within viewport.
  await page.setViewportSize({ width: 390, height: 844 })
  await exField.scrollIntoViewIfNeeded()
  await assertNoHorizontalOverflow(page)

  const chipBoxes = await exField.locator('.rs__multi-value').evaluateAll((elements) =>
    elements.map((el) => {
      const rect = el.getBoundingClientRect()
      return { left: rect.left, right: rect.right, width: rect.width, height: rect.height }
    }),
  )
  expect(chipBoxes).toHaveLength(2)
  for (const box of chipBoxes) {
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(390.5)
    expect(box.height).toBeGreaterThanOrEqual(40)
  }

  // Open dropdown on mobile and confirm options stay within the 390px viewport.
  await exField.locator('input.rs__input').click()
  const menu = exField.locator('.rs__menu')
  await expect(menu).toBeVisible()
  const menuBox = await menu.boundingBox()
  expect(menuBox).not.toBeNull()
  expect(menuBox!.x).toBeGreaterThanOrEqual(0)
  expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(390.5)
  await assertNoHorizontalOverflow(page)

  await cms.update(`/api/artworks/${workId}?draft=true&locale=zh`, { images: [plate] })
})

test('HIY-48 read-only editor cannot edit or remove artwork relations', async ({ cms, page, playwright, baseURL }) => {
  const adminReq = await createMfaApiContext(playwright, baseURL!, 'admin')
  try {
    const email = 'hiy118-readonly-editor@example.test'
    const password = 'hiy118-local-test-password'
    const createUser = await adminReq.post('/api/users', {
      headers: cms.headers,
      data: { email, newPassword: password, role: 'editor', assignedCollections: ['exhibitions'] },
    })
    expect(createUser.ok(), await createUser.text()).toBeTruthy()

    const poster = await cms.upload('hiy118-ro-poster.webp', 'HIY118 RO poster')
    const plate = await cms.upload('hiy118-ro-plate.webp', 'HIY118 RO plate')
    const exId = await cms.publish('exhibitions', { title: 'HIY118 ReadOnly Ex', poster, startDate: '2025-01-10' }, 'HIY118 不可编辑展览')
    const pubId = await cms.publish('publications', { title: 'HIY118 ReadOnly Pub', publishedAt: '2025-02-10' }, 'HIY118 不可编辑出版物')
    const workId = await cms.publish(
      'artworks',
      { title: 'HIY118 ReadOnly Work', images: [plate], relatedExhibitions: [exId], relatedPublications: [pubId] },
      'HIY118 不可编辑作品',
    )

    await enrollAndSignInNewUser(page, baseURL!, email, password)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/admin/collections/artworks/${workId}?locale=zh`)
    await page.waitForLoadState('networkidle')

    await expect(page.getByText(/^(Read only|只读)$/)).toBeVisible()
    await expect(page.locator('#action-save')).toHaveCount(0)

    const exField = page.locator('#field-relatedExhibitions')
    const pubField = page.locator('#field-relatedPublications')
    await expect(exField).toContainText('HIY118 不可编辑展览')
    await expect(pubField).toContainText('HIY118 不可编辑出版物')

    // Read-only React Select disables selection and hides remove controls.
    await expect(exField.locator('.rs--is-disabled')).toHaveCount(1)
    await expect(pubField.locator('.rs--is-disabled')).toHaveCount(1)
    await expect(exField.locator('input.rs__input')).toBeDisabled()
    await expect(pubField.locator('input.rs__input')).toBeDisabled()
    await expect(exField.locator('.multi-value-remove')).toBeHidden()
    await expect(pubField.locator('.multi-value-remove')).toBeHidden()
  } finally {
    await adminReq.dispose()
  }
})

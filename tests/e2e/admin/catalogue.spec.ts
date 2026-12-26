import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

test('paginates works and search, then preserves page two through the artwork viewer', async ({ cms, page, request }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('pagination-proof.webp', 'Pagination proof')
  const genre = await cms.create('taxonomyTerms', { kind: 'genre', name: 'Pagination genre', slug: 'pagination-genre' })
  const medium = await cms.create('taxonomyTerms', { kind: 'medium', name: 'Pagination medium', slug: 'pagination-medium' })
  const support = await cms.create('taxonomyTerms', { kind: 'support', name: 'Pagination support', slug: 'pagination-support' })
  for (let index = 1; index <= 21; index++) {
    const number = String(index).padStart(2, '0')
    await cms.publish('artworks', {
      title: `Pagination Proof ${number}`, genre: [genre], medium: [medium], support: [support],
      dateValue: '2060', datePrecision: 'year', width: 40, height: 30, images: [image],
    }, `分页测试 ${number}`)
  }

  await page.goto('/en/works?genre=pagination-genre&sort=title-asc')
  const grid = page.locator('[data-archive-page=works]')
  const workLinks = grid.getByRole('link', { name: /Pagination Proof/ })
  const pagination = page.getByRole('navigation', { name: 'Pagination' })
  await expect(workLinks).toHaveCount(20)
  await expect(workLinks.first()).toHaveText(/Pagination Proof 01/)
  await expect(pagination.getByText('Total 21 artworks')).toBeVisible()
  await pagination.getByRole('link', { name: 'Next page' }).click()
  await expect(workLinks).toHaveCount(1)
  await expect(workLinks.first()).toHaveText(/Pagination Proof 21/)
  await workLinks.first().click()
  await expect(page).toHaveURL(/pagination-proof-21\?.*page=2/)
  await expect(page.getByRole('link', { name: 'Previous work' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Next work' })).toHaveCount(0)
  await expect(page.getByText(/Pagination medium/)).toBeVisible()
  await expect(page.getByText(/Pagination support/)).toBeVisible()
  await expect(page.getByText(/30 × 40 cm/)).toBeVisible()
  await page.getByRole('link', { name: 'Close' }).click()
  await expect(page).toHaveURL(/\/works\?.*page=2/)
  await pagination.getByRole('combobox', { name: 'Artworks per page' }).selectOption('40')
  await expect(page).toHaveURL(/perPage=40/)
  await expect(page).not.toHaveURL(/[?&]page=/)
  await expect(workLinks).toHaveCount(21)
  await pagination.getByRole('combobox', { name: 'Artworks per page' }).selectOption('60')
  await expect(page).toHaveURL(/perPage=60/)
  await workLinks.first().click()
  await expect(page).toHaveURL(/perPage=60/)
  await page.getByRole('link', { name: 'Close' }).click()
  await expect(page).toHaveURL(/\/works\?.*perPage=60/)
  await pagination.getByRole('combobox', { name: 'Artworks per page' }).selectOption('20')
  await expect(workLinks).toHaveCount(20)
  const jump = pagination.getByLabel('Go to Page')
  await jump.fill('99')
  await jump.press('Enter')
  await expect(page).toHaveURL(/[?&]page=2/)
  await expect(workLinks).toHaveCount(1)
  await jump.fill('0')
  await jump.press('Enter')
  await expect(jump).toHaveValue('2')
  await page.getByRole('checkbox', { name: 'Pagination medium', exact: true }).check()
  await expect(page).toHaveURL(/medium=pagination-medium/)
  await expect(page).not.toHaveURL(/[?&]page=/)
  await page.getByRole('checkbox', { name: 'Pagination support', exact: true }).check()
  await expect(page).toHaveURL(/support=pagination-support/)
  await page.getByRole('checkbox', { name: 'S', exact: true }).check()
  await expect(page).toHaveURL(/size=s/)
  await expect(workLinks).toHaveCount(20)

  await page.goto('/en/search?q=Pagination+Proof')
  await expect(page.getByRole('link', { name: /Pagination Proof/ })).toHaveCount(20)
  await page.getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(/q=Pagination\+Proof.*page=2/)
  await expect(page.getByRole('link', { name: /Pagination Proof 21/ })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Next page' })).toHaveCount(0)
  const results = await request.get('/api/search?locale=zh&q=%E5%88%86%E9%A1%B5%E6%B5%8B%E8%AF%95&page=2')
  expect(results.ok()).toBeTruthy()
  expect(await results.json()).toMatchObject({
    docs: [{ title: '分页测试 21', href: '/zh/works/pagination-proof-21' }],
    totalDocs: 21, page: 2, totalPages: 2, hasPrevPage: true, hasNextPage: false,
  })
})

test('keeps timeline expansion in the URL and resets it when the decade changes', async ({ cms, page }) => {
  for (const number of [1, 2, 3, 4]) {
    await cms.publish('biographyEvents', {
      title: `Timeline proof ${number}`, dateValue: '1976', datePrecision: 'year',
    }, `年表测试 ${number}`)
  }
  await page.goto('/en/timeline')
  const records = page.getByRole('heading', { name: /Timeline proof/ })
  await expect(records).toHaveCount(3)
  await page.getByRole('link', { name: 'More', exact: true }).click()
  await expect(page).toHaveURL(/expanded=1976%3Abiography/)
  await expect(records).toHaveCount(4)
  await page.reload()
  await expect(records).toHaveCount(4)
  await page.getByRole('link', { name: 'Collapse' }).click()
  await expect(records).toHaveCount(3)
  await page.getByRole('link', { name: 'More', exact: true }).click()
  await page.getByRole('link', { name: '1980s' }).click()
  await expect(page).toHaveURL(/from=1980&to=1989/)
  await expect(page).not.toHaveURL(/expanded=/)
  await expect(records).toHaveCount(0)
})

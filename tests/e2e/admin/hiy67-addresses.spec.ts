import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

// HIY-67: what the forms do about web addresses. The rules themselves are covered by
// tests/integration/cms/hiy67-addresses.test.ts.

// The genres are shared by the whole run, so another spec may have made this one already.
async function fixedGenre(request: APIRequestContext, headers: Record<string, string>): Promise<number> {
  const found = await (await request.get('/api/taxonomyTerms?where[kind][equals]=genre&where[slug][equals]=landscape&depth=0')).json()
  if (found.docs.length) return found.docs[0].id
  const made = await request.post('/api/taxonomyTerms?locale=en', { headers, data: { kind: 'genre', name: 'Landscape', _other_name: '风景' } })
  expect(made.ok(), await made.text()).toBeTruthy()
  return (await made.json()).doc.id
}

// The address sits in a collapsed section, whose open state Payload remembers per account.
async function openAddress(page: Page) {
  await expect(async () => {
    if (!(await page.locator('#field-slug').isVisible())) await page.locator('.collapsible__toggle').last().click()
    await expect(page.locator('#field-slug')).toBeVisible({ timeout: 1000 })
  }).toPass()
}

test('says why an address is refused, replaces it with a generated one, and locks it once published', async ({ cms, page, baseURL }) => {
  await signInPageWithMfaSession(page, 'editor', baseURL)
  const image = await cms.upload('hiy67-address.webp', 'address')
  await cms.create('artworks', { title: 'Address Holder', images: [image] }, '?draft=true&locale=en')

  await page.goto('/admin/collections/artworks/create?locale=en')
  await openAddress(page)
  const address = page.locator('#field-slug')
  await expect(address).toHaveAttribute('placeholder', 'Added on save')
  await page.locator('#field-title').fill('Address Meadow')
  await page.locator('#action-save-draft').click()
  await page.waitForURL(/artworks\/\d+/)
  await openAddress(page)
  await expect(address).toHaveValue('address-meadow')
  const id = page.url().match(/artworks\/(\d+)/)![1]

  await address.fill('address-holder')
  await page.locator('#action-save-draft').click()
  await expect(page.getByText('Another record already uses this address.')).toBeVisible()
  await expect(page.getByText('The other entry may still be a draft.')).toBeVisible()

  await page.getByRole('button', { name: 'Generate again' }).click()
  await expect(address).toHaveValue('address-meadow')
  await expect(page.getByText('Another record already uses this address.')).toBeHidden()

  await cms.update(`/api/artworks/${id}?draft=true&locale=en`, { title: 'Address Meadow', images: [image] })
  await cms.update(`/api/artworks/${id}?locale=en`, { _status: 'published' })
  await page.reload()
  await openAddress(page)
  await expect(address).toHaveValue('address-meadow')
  await expect(address).not.toBeEditable()
  await expect(page.getByText('The address cannot change after the first publication.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generate again' })).toBeHidden()
})

test('keeps a fixed genre as it is and lets its copy change', async ({ cms, page, baseURL }) => {
  await signInPageWithMfaSession(page, 'admin', baseURL)
  const id = await fixedGenre(page.context().request, cms.headers)
  await page.goto(`/admin/collections/taxonomyTerms/${id}`)
  await expect(page.locator('#field-slug')).not.toBeEditable()

  await page.setViewportSize({ width: 320, height: 900 })
  await page.locator('.doc-controls__popup button').first().click()
  await expect(page.locator('#action-delete')).toBeHidden()
  await expect(page.locator('#fixed-genre-no-delete')).toBeInViewport({ ratio: 1 })
  await page.locator('#action-duplicate').click()
  await page.waitForURL((url) => /taxonomyTerms\/\d+$/.test(url.pathname) && !url.pathname.endsWith(`/${id}`))
  await expect(page.locator('#field-slug')).toHaveValue(/^landscape-[0-9a-f]{8}$/)
  await expect(page.locator('#field-slug')).toBeEditable()
})

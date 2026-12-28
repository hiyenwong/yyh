import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

for (const filter of ['search', 'status'] as const) {
  test(`native bulk unpublish across all pages with ${filter}, reopen editor and refresh visitor`, async ({ cms, page }) => {
    test.setTimeout(150_000)
    page.setDefaultTimeout(15_000)
    const marker = `HIY74-${filter}`
    const ids: number[] = []
    for (let n = 0; n < 22; n++) {
      const id = await cms.create('quotes', { text: `${marker} public ${n}`, _status: 'published' }, '?locale=en')
      await cms.update(`/api/quotes/${id}?locale=en&draft=true`, { text: `${marker} latest ${n}` })
      await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: `未完成 ${marker} ${n}` })
      ids.push(id)
    }
    // A public-text match that no longer matches the latest draft must remain public.
    const excluded = await cms.create('quotes', { text: `${marker} public excluded`, _status: 'published' }, '?locale=en')
    await cms.update(`/api/quotes/${excluded}?locale=en&draft=true`, { text: 'Changed outside the search' })
    await page.goto(`/api/quotes/${ids[0]}?locale=en`)
    await expect(page.locator('body')).toContainText(`${marker} public 0`)
    await page.context().addCookies((await cms.request.storageState()).cookies)
    await page.goto('/admin/collections/quotes?locale=en&limit=10')
    await page.getByLabel('Interface language').selectOption('en')
    await page.getByRole('textbox', { name: /Search/ }).fill(`${marker} latest`)
    await expect.poll(() => new URL(page.url()).searchParams.get('search')).toBe(`${marker} latest`)
    await expect(page.locator('table tbody tr')).toHaveCount(10)
    await expect(page.locator('table tbody tr').first()).toContainText(`${marker} latest`)
    await page.screenshot({ path: `test-results/hiy74/${filter}-list.png` })
    if (filter === 'status') {
      // Use the native list URL for a user Draft filter, retained alongside search.
      const url = new URL(page.url())
      url.searchParams.set('where[and][0][_status][equals]', 'draft')
      await page.goto(url.href)
      await expect(page.locator('table tbody tr')).toHaveCount(10)
    }
    await page.locator('#select-all').check()
    await expect(page.locator('#select-all-across-pages')).toContainText('22')
    await page.locator('#select-all-across-pages').click()
    await page.getByRole('button', { name: 'Unpublish', exact: true }).click()
    const modal = page.locator('.confirmation-modal')
    await expect(modal).toBeVisible()
    await modal.screenshot({ path: `test-results/hiy74/${filter}-confirmation.png` })
    const response = page.waitForResponse((response) => response.request().method() === 'PATCH' && new URL(response.url()).pathname === '/api/quotes')
    await modal.getByRole('button', { name: /Confirm/ }).click()
    const result = await response
    expect(result.status()).toBe(200)
    expect((await result.json()).docs).toHaveLength(22)
    expect((await cms.request.get(`/api/quotes/${excluded}?locale=en`)).status()).toBe(200)
    await page.goto(`/admin/collections/quotes/${ids[0]}?locale=en`)
    await expect(page.getByRole('textbox', { name: /^Quote/ }).first()).toHaveValue(`${marker} latest 0`)
    await page.reload()
    await expect(page.getByRole('textbox', { name: /^Quote/ }).first()).toHaveValue(`${marker} latest 0`)
    const zh = await (await cms.request.get(`/api/quotes/${ids[0]}?locale=zh&draft=true`)).json()
    expect(zh.text).toBe(`未完成 ${marker} 0`)
    await page.context().clearCookies()
    await page.goto(`/api/quotes/${ids[0]}?locale=en`)
    await page.reload()
    await expect(page.locator('body')).not.toContainText(`${marker} public 0`)
    await expect(page.locator('body')).not.toContainText(`${marker} latest`)
  })
}

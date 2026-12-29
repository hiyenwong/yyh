import { expect } from '@playwright/test'
import { test, textBody } from './archive-fixtures'

for (const filter of ['search', 'status'] as const) {
  test(`native bulk unpublish across all pages with ${filter}, reopen editor and refresh visitor`, async ({ cms, page, baseURL, request }) => {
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
    await page.context().addCookies([{ name: 'payload-lng', value: 'en', url: baseURL! }])
    await page.goto('/admin/collections/quotes?locale=en&limit=10')
    await page.waitForLoadState('networkidle')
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
    expect((await request.get(`/api/quotes/${excluded}?locale=en`)).status()).toBe(200)
    await page.goto(`/admin/collections/quotes/${ids[0]}?locale=en`)
    await expect(page.locator('#field-_other_text')).toHaveValue(`${marker} latest 0`)
    await expect(page.locator('#field-text')).toHaveValue(`未完成 ${marker} 0`)
    await page.reload()
    await expect(page.locator('#field-_other_text')).toHaveValue(`${marker} latest 0`)
    await expect(page.locator('#field-text')).toHaveValue(`未完成 ${marker} 0`)
    const zh = await (await cms.request.get(`/api/quotes/${ids[0]}?locale=zh&draft=true`)).json()
    expect(zh.text).toBe(`未完成 ${marker} 0`)
    await page.context().clearCookies()
    await page.goto(`/api/quotes/${ids[0]}?locale=en`)
    await page.reload()
    await expect(page.locator('body')).not.toContainText(`${marker} public 0`)
    await expect(page.locator('body')).not.toContainText(`${marker} latest`)
  })
}

for (const selection of ['multiple', 'all-pages'] as const) {
  test(`D1 bilingual articles retain the user status filter during ${selection} unpublish`, async ({ cms, page, request, baseURL }) => {
    test.setTimeout(150_000)
    const marker = `D1-${selection}`
    const ids: number[] = []
    for (let n = 0; n < 22; n++) {
      const id = await cms.create('articles', { title: `${marker} English ${n}`, body: textBody('Body'), type: 'literature' }, '?locale=en&draft=true')
      await cms.update(`/api/articles/${id}?locale=zh&draft=true`, { title: `${marker} 中文 ${n}`, body: textBody('正文') })
      await cms.update(`/api/articles/${id}?locale=${n % 3 === 0 ? 'en' : 'zh'}${n % 3 === 2 ? '&publishAllLocales=true' : ''}`, { _status: 'published' })
      await cms.update(`/api/articles/${id}?locale=zh&draft=true`, { title: `${marker} 最新 ${n}` })
      ids.push(id)
    }
    // Same search match, different latest-draft status: this record must stay public.
    const excluded = await cms.create('articles', { title: `${marker} excluded`, body: textBody('Body'), type: 'literature' }, '?locale=en&draft=true')
    await cms.update(`/api/articles/${excluded}?locale=zh&draft=true`, { title: `${marker} 筛选外`, body: textBody('正文') })
    await cms.update(`/api/articles/${excluded}?locale=zh&publishAllLocales=true`, { _status: 'published' })
    const excludedDraft = await (await cms.request.get(`/api/articles/${excluded}?locale=all&draft=true&fallback-locale=null`)).json()
    await page.context().addCookies((await cms.request.storageState()).cookies)
    await page.context().addCookies([{ name: 'payload-lng', value: 'en', url: baseURL! }])
    await page.goto(`/admin/collections/articles?locale=zh&limit=10&search=${marker}&where[and][0][_status][equals]=draft`)
    await page.waitForLoadState('networkidle')
    await expect(page.locator('table tbody tr')).toHaveCount(10)
    await expect(page.locator('table tbody')).not.toContainText('筛选外')
    const chosen = selection === 'all-pages' ? ids : [] as number[]
    if (selection === 'all-pages') {
      await page.locator('#select-all').check()
      await expect(page.locator('#select-all-across-pages')).toContainText('22')
      await page.locator('#select-all-across-pages').click()
    } else {
      for (const row of (await page.locator('table tbody tr').all()).slice(0, 2)) {
        const href = await row.locator('a[href*="/admin/collections/articles/"]').first().getAttribute('href')
        chosen.push(Number(href!.match(/articles\/(\d+)/)![1]))
        await row.locator('input[type=checkbox]').check()
      }
    }
    await page.screenshot({ path: `test-results/hiy74/d1-${selection}-list.png` })
    await page.getByRole('button', { name: 'Unpublish', exact: true }).click()
    const modal = page.locator('.confirmation-modal')
    await expect(modal).toBeVisible()
    await modal.screenshot({ path: `test-results/hiy74/d1-${selection}-confirmation.png` })
    const pending = page.waitForResponse((response) => response.request().method() === 'PATCH' && new URL(response.url()).pathname === '/api/articles')
    await modal.getByRole('button', { name: /Confirm/ }).click()
    const response = await pending
    expect(response.status()).toBe(200)
    const result = await response.json()
    expect(result.errors).toEqual([])
    expect(result.docs.map((doc: { id: number }) => doc.id).sort()).toEqual([...chosen].sort())
    for (const [index, id] of ids.entries()) {
      for (const locale of ['zh', 'en']) {
        const beforePublic = index % 3 === 2 || (index % 3 === 0 ? locale === 'en' : locale === 'zh')
        expect((await request.get(`/api/articles/${id}?locale=${locale}`)).status(), `${id} ${locale}`).toBe(!chosen.includes(id) && beforePublic ? 200 : 404)
      }
      const draft = await (await cms.request.get(`/api/articles/${id}?locale=all&draft=true&fallback-locale=null`)).json()
      expect(draft.title).toEqual({ en: `${marker} English ${index}`, zh: `${marker} 最新 ${index}` })
    }
    for (const locale of ['zh', 'en']) expect((await request.get(`/api/articles/${excluded}?locale=${locale}`)).status()).toBe(200)
    expect(await (await cms.request.get(`/api/articles/${excluded}?locale=all&draft=true&fallback-locale=null`)).json()).toEqual(excludedDraft)
    await page.goto(`/admin/collections/articles/${chosen[0]}?locale=zh`)
    await expect(page.locator('#field-title')).toHaveValue(`${marker} 最新 ${ids.indexOf(chosen[0])}`)
    await page.reload()
    await expect(page.locator('#field-_other_title')).toHaveValue(`${marker} English ${ids.indexOf(chosen[0])}`)
  })
}

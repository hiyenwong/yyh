import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// HIY-15 director review: menu items to press, and the header at 200% text size, on a 390px phone.
type Ui = 'en' | 'zh'

async function openQuote(page: Page, cms: { create: (c: string, d: Record<string, unknown>, q?: string) => Promise<number>; update: (p: string, d: Record<string, unknown>) => Promise<void> }, baseURL: string | undefined, ui: Ui) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
  await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
  const id = await cms.create('quotes', { text: `Published ${ui}`, _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=en&draft=true`, { text: `A changed draft ${ui}` })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/admin/collections/quotes/${id}`)
  await page.waitForLoadState('networkidle')
}

for (const ui of ['en', 'zh'] as const) {
  test(`menu items are at least 36px tall on a phone (${ui})`, async ({ cms, page, baseURL }) => {
    await openQuote(page, cms, baseURL, ui)
    for (const trigger of ['#action-save-popup .popup-button', '.doc-controls__popup .popup-button']) {
      await page.locator(trigger).first().click()
      const items = page.locator('.popup__content:not(.popup__hidden-content) button, .popup__content:not(.popup__hidden-content) a')
      await expect(items.first()).toBeVisible()
      const heights = await items.evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length > 0).map((node) => node.getBoundingClientRect().height))
      expect(heights.length, trigger).toBeGreaterThan(0)
      for (const height of heights) expect(height, trigger).toBeGreaterThanOrEqual(35.5)
      await page.keyboard.press('Escape')
      await page.mouse.click(5, 400)
    }
  })

  test(`at 200% text the breadcrumbs are not cut and the revert row wraps (${ui})`, async ({ cms, page, baseURL }) => {
    await openQuote(page, cms, baseURL, ui)
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
    await page.waitForTimeout(300)
    const found = await page.evaluate(() => {
      const crumbs = [...document.querySelectorAll<HTMLElement>('.step-nav, .step-nav > *')]
      const cut = crumbs.filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.className.toString())
      const wrapper = document.querySelector<HTMLElement>('.app-header__step-nav-wrapper')
      const clipped = [...(wrapper ? [wrapper] : []), ...crumbs].filter((element) => element.scrollHeight > element.clientHeight + 1).map((element) => `${element.className.toString()} ${element.scrollHeight}>${element.clientHeight}`)
      const revert = document.querySelector<HTMLElement>('#action-revert-to-published')
      const row = revert?.closest<HTMLElement>('.doc-controls__status, .status, [class*="status"]')
      const box = revert?.getBoundingClientRect()
      const dates = [...document.querySelectorAll<HTMLElement>('.doc-controls__value')].map((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const lines = [...range.getClientRects()].filter((rect) => rect.width > 0)
        return lines.every((line, index) => index === 0 || line.top >= lines[index - 1].bottom - 0.5)
      })
      return {
        dates,
        cut, clipped, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        revertRight: box?.right ?? null, revertLeft: box?.left ?? null,
        rowOverflow: row ? row.scrollWidth - row.clientWidth : null,
      }
    })
    expect(found.cut).toEqual([])
    expect(found.dates.length).toBeGreaterThan(0)
    expect(found.dates.every(Boolean)).toBe(true)
    expect(found.clipped).toEqual([])
    expect(found.overflow).toBeLessThanOrEqual(0)
    expect(found.revertLeft).toBeGreaterThanOrEqual(-0.5)
    expect(found.revertRight).toBeLessThanOrEqual(390.5)
    expect(found.rowOverflow ?? 0).toBeLessThanOrEqual(0)
  })

  test(`at the normal text size the breadcrumbs are not cut either (${ui})`, async ({ cms, page, baseURL }) => {
    await openQuote(page, cms, baseURL, ui)
    const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.app-header__step-nav-wrapper, .step-nav, .step-nav > *')]
      .filter((element) => element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1).map((element) => element.className.toString()))
    expect(clipped).toEqual([])
  })
}

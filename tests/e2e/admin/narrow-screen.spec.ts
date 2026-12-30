import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// HIY-15 D1–D4: the edit pages of the admin on a phone. Overlap is checked control by control, because
// no sideways overflow does not mean nothing is covered.
const widths = [320, 375, 390, 599, 600, 767] as const
const interfaces = ['en', 'zh'] as const
type Ui = (typeof interfaces)[number]
const BAR = '.doc-controls__controls-wrapper'

async function signIn(page: Page, baseURL: string | undefined, ui: Ui, role: 'admin' | 'editor' = 'admin') {
  const login = await page.request.post('/api/users/login', { data: { email: `${role}@example.test`, password: process.env[role === 'admin' ? 'E2E_ADMIN_PASSWORD' : 'E2E_EDITOR_PASSWORD'] } })
  expect(login.ok()).toBeTruthy()
  await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
}

async function open(page: Page, path: string, width: number, height = 844) {
  await page.setViewportSize({ width, height })
  await page.goto(path)
  await page.waitForLoadState('networkidle')
}

type Box = { name: string; x: number; y: number; width: number; height: number }

// Every control of the sticky area that a person can see or press.
const controlsOf = (page: Page): Promise<Box[]> => page.evaluate((selector) => {
  const bar = document.querySelector(selector)
  if (!bar) return []
  return [...bar.querySelectorAll<HTMLElement>('button, a[href], .yyh-immediate')]
    .filter((element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden')
    .map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return { name: element.id || element.className.toString().split(' ')[0] || element.tagName, x, y, width, height }
    })
}, BAR)

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5

function expectSeparate(boxes: Box[], width: number, where: string) {
  for (const [index, box] of boxes.entries()) {
    expect(box.x, `${where}: ${box.name} left edge at ${width}px`).toBeGreaterThanOrEqual(-0.5)
    expect(box.x + box.width, `${where}: ${box.name} right edge at ${width}px`).toBeLessThanOrEqual(width + 0.5)
    for (const other of boxes.slice(index + 1)) expect(overlaps(box, other), `${where}: ${box.name} overlaps ${other.name} at ${width}px`).toBe(false)
  }
}

for (const ui of interfaces) {
  test(`the action area of each kind of page has no overlap and 44px buttons on a phone (${ui})`, async ({ cms, page, baseURL }) => {
    test.setTimeout(170_000)
    page.setDefaultTimeout(10_000)
    const article = await cms.create('articles', { title: `Narrow article ${ui}`, summary: 'Excerpt', type: 'literature' }, '?draft=true&locale=en')
    await signIn(page, baseURL, ui)
    const pages = [`/admin/collections/articles/${article}?locale=zh`, '/admin/collections/quotes/create', '/admin/globals/siteSettings', '/admin/globals/homePage?locale=zh', '/admin/collections/users/create']
    for (const path of pages) {
      for (const width of widths) {
        await open(page, path, width)
        const boxes = await controlsOf(page)
        expect(boxes.length, `${path} at ${width}`).toBeGreaterThan(0)
        expectSeparate(boxes, width, path)
        for (const box of boxes.filter((entry) => !entry.name.includes('immediate'))) expect(box.height, `${path}: ${box.name} at ${width}px`).toBeGreaterThanOrEqual(43.5)
      }
    }
  })

  test(`the header has two rows that do not overlap, and the page has no sideways overflow (${ui})`, async ({ cms, page, baseURL }) => {
    test.setTimeout(120_000)
    page.setDefaultTimeout(10_000)
    const long = `A very long title that goes on and on, far beyond the width of a phone screen ${ui}`
    const article = await cms.create('articles', { title: long, summary: 'Excerpt', type: 'literature' }, '?draft=true&locale=en')
    await signIn(page, baseURL, ui)
    for (const width of widths) {
      await open(page, `/admin/collections/articles/${article}?locale=zh`, width)
      const header = await page.evaluate(() => {
        const rect = (selector: string) => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : undefined }
        const controls = [...document.querySelectorAll<HTMLElement>('.app-header button, .app-header select, .app-header a[href]')]
          .filter((element) => element.getClientRects().length > 0 && !element.closest('.step-nav'))
          .map((element) => { const { x, y, width: w, height } = element.getBoundingClientRect(); return { name: element.className.toString().split(' ')[0] || element.tagName, x, y, width: w, height } })
        const last = document.querySelector('.step-nav__last')
        return { controls, steps: rect('.app-header__step-nav-wrapper'), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, lastTruncated: last ? last.scrollWidth > last.clientWidth : false, nav: [...document.querySelectorAll('.step-nav > *')].map((element) => element.getBoundingClientRect().right) }
      })
      expect(header.overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0)
      expectSeparate(header.controls, width, 'header')
      const firstRowBottom = Math.max(...header.controls.map((box) => box.y + box.height))
      expect(header.steps?.y, `breadcrumbs under the controls at ${width}px`).toBeGreaterThanOrEqual(firstRowBottom - 8)
      // Only the last breadcrumb is shortened, and nothing runs past the screen.
      for (const right of header.nav) expect(right).toBeLessThanOrEqual(width + 0.5)
    }
  })
}

test('after scrolling the actions and the public-at-once note stay in view, and a jump puts the label 8px under them', async ({ cms, page, baseURL }) => {
  page.setDefaultTimeout(10_000)
  const article = await cms.create('articles', { title: 'Jump article', summary: 'Excerpt', type: 'literature' }, '?draft=true&locale=en')
  await signIn(page, baseURL, 'en')
  for (const width of [320, 390]) {
    await open(page, '/admin/globals/siteSettings', width, 600)
    await page.evaluate(() => window.scrollTo(0, 400))
    const note = page.locator('.yyh-immediate')
    await expect(note).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#action-save')).toBeInViewport({ ratio: 1 })
    expect(await page.locator('.doc-controls__controls-wrapper').evaluate((bar) => bar.getBoundingClientRect().top)).toBeCloseTo(0, 0)
    // Nothing of the previews peeks out above the note.
    expect(await note.evaluate((element) => element.getBoundingClientRect().top)).toBeCloseTo(8, 0)

    await open(page, `/admin/collections/articles/${article}?locale=zh`, width, 700)
    await page.evaluate(() => window.scrollTo(0, 700))
    await expect(page.locator('#action-save')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#preview-zh')).not.toBeInViewport()
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.getByRole('button', { name: 'title', exact: true }).first().click()
    const settled = await page.evaluate(() => {
      const bar = document.querySelector('.doc-controls__controls-wrapper')?.getBoundingClientRect()
      const label = document.querySelector('label[for="field-title"]')?.getBoundingClientRect()
      return { barBottom: bar?.bottom ?? 0, labelTop: label?.top ?? 0, focused: document.activeElement?.id }
    })
    expect(settled.focused).toBe('field-title')
    expect(Math.abs(settled.labelTop - (settled.barBottom + 8)), `label ${settled.labelTop} under bar ${settled.barBottom} at ${width}px`).toBeLessThanOrEqual(2)
  }
})

test('the home page opens on the form on a phone and a tablet, and what is done there is not saved for the desktop', async ({ page, baseURL }) => {
  page.setDefaultTimeout(10_000)
  // The editor: the home page may be locked by the editor's other tests, never by this account's.
  await signIn(page, baseURL, 'en', 'editor')
  const toggler = page.locator('#live-preview-toggler')
  const preference = async () => (await (await page.request.get('/api/payload-preferences/global-homePage')).json()).value?.editViewType
  // The desktop preference: the preview is open.
  await open(page, '/admin/globals/homePage?locale=zh', 1440, 1000)
  await expect(toggler).toHaveClass(/live-preview-toggler--active/)
  const before = await preference()
  for (const width of [390, 768, 1024]) {
    await open(page, '/admin/globals/homePage?locale=zh', width, 900)
    await expect(toggler, `${width}px opens on the form`).not.toHaveClass(/live-preview-toggler--active/)
    await toggler.click()
    await expect(toggler).toHaveClass(/live-preview-toggler--active/)
    await toggler.click()
  }
  expect(await preference()).toBe(before)
  await open(page, '/admin/globals/homePage?locale=zh', 1025, 900)
  await expect(toggler).toHaveClass(/live-preview-toggler--active/)
  await open(page, '/admin/globals/homePage?locale=zh', 1440, 1000)
  await expect(toggler).toHaveClass(/live-preview-toggler--active/)
  // The switch has words on a phone.
  await open(page, '/admin/globals/homePage?locale=zh', 390, 900)
  expect(await toggler.evaluate((element) => getComputedStyle(element, '::after').content)).toBe('"Preview"')
  await toggler.click()
  expect(await toggler.evaluate((element) => getComputedStyle(element, '::after').content)).toBe('"Back to edit"')
})

test('the publish window has 44px buttons on a phone, 32px on a desktop, and the long button wraps inside itself', async ({ cms, page, baseURL }) => {
  test.setTimeout(90_000)
  page.setDefaultTimeout(10_000)
  const id = await cms.publish('articles', { title: 'Window article', type: 'literature' }, '窗口文章')
  await cms.update(`/api/articles/${id}?locale=zh&draft=true`, { title: '窗口文章（改）' })
  await signIn(page, baseURL, 'en')
  const dialog = page.getByRole('dialog')
  const sizes = async () => dialog.evaluate((element) => {
    const textLines = (button: HTMLElement) => { const range = document.createRange(); range.selectNodeContents(button); return new Set([...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.top / 4))).size }
    return [...element.querySelectorAll<HTMLElement>('button')]
    .filter((button) => button.getClientRects().length > 0 && getComputedStyle(button).visibility !== 'hidden')
    .map((button) => { const { x, y, width, height } = button.getBoundingClientRect(); return { name: button.textContent?.trim() ?? '', x, y, width, height, lines: textLines(button) } })
  })
  for (const [width, minimum, maximum] of [[320, 44, 200], [390, 44, 200], [1440, 30, 40]] as const) {
    await open(page, `/admin/collections/articles/${id}?locale=zh`, width, 900)
    await page.locator('#action-save').click()
    await dialog.getByRole('checkbox', { name: /^Chinese/ }).check()
    await dialog.getByRole('checkbox', { name: /^English/ }).check()
    const buttons = await sizes()
    await page.screenshot({ path: `test-results/publish-window-${width}.png` })
    expect(buttons.length).toBeGreaterThanOrEqual(4)
    for (const button of buttons) {
      expect(button.height, `${button.name} at ${width}px`).toBeGreaterThanOrEqual(minimum - 0.5)
      expect(button.height, `${button.name} at ${width}px`).toBeLessThanOrEqual(maximum)
    }
    for (const [index, button] of buttons.entries()) {
      for (const other of buttons.slice(index + 1)) expect(overlaps({ ...button }, { ...other }), `${button.name} overlaps ${other.name} at ${width}px`).toBe(false)
    }
    await expect(dialog.getByRole('button', { name: 'Publish Chinese and English' })).toBeVisible()
    if (width === 320) {
      const long = buttons.find((button) => button.name === 'Publish Chinese and English')
      expect(long?.lines, 'the text wraps onto two lines in the button').toBe(2)
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
})

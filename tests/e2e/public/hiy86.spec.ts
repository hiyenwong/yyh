import { expect, test } from '@playwright/test'
import { pageLocales } from './mode'

test('HIY-86 X1 latest filter after a header navigation cannot resurrect the old URL', async ({ page }) => {
  await page.goto('/en/works?genre=figure', { waitUntil: 'networkidle' })
  let release = () => {}
  let pendingRequests = 0
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/en/works**', async (route) => {
    if (route.request().headers()['rsc'] || new URL(route.request().url()).searchParams.has('_rsc')) {
      pendingRequests++
      await held
    }
    await route.continue().catch(() => {})
  })
  const abstract = page.getByRole('checkbox', { name: 'Abstract', exact: true })
  try {
    await abstract.check()
    await expect.poll(() => pendingRequests).toBeGreaterThan(0)
    await page.getByRole('banner').getByRole('link', { name: 'Works', exact: true }).click({ noWaitAfter: true })
    await expect(abstract).not.toBeChecked()
    await expect(page.getByRole('checkbox', { name: 'Figure', exact: true })).not.toBeChecked()
    await abstract.check()
  } finally { release() }
  await expect(page).toHaveURL(/\/en\/works\?genre=abstract$/)
  await expect(abstract).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Figure', exact: true })).not.toBeChecked()
})

test('HIY-86 X2 pagination uses the pending page size and retains last-page keyboard focus', async ({ page }) => {
  await page.goto('/en/works?perPage=40', { waitUntil: 'networkidle' })
  let release = () => {}
  let pendingRequests = 0
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/en/works**', async (route) => {
    if (route.request().headers()['rsc'] || new URL(route.request().url()).searchParams.has('_rsc')) {
      pendingRequests++
      await held
    }
    await route.continue().catch(() => {})
  })
  const next = page.getByRole('link', { name: 'Next page', exact: true })
  try {
    await page.getByRole('combobox', { name: 'Artworks per page' }).selectOption('20')
    await expect.poll(() => pendingRequests).toBeGreaterThan(0)
    await expect(next).not.toHaveAttribute('aria-disabled', 'true')
    await next.focus()
    await page.keyboard.press('Enter')
    await expect(next).toHaveAttribute('aria-disabled', 'true')
    await expect(next).toBeFocused()
  } finally { release() }
  await expect(page).toHaveURL(/\/en\/works\?page=2$/)
  await expect(next).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/en\/works\?page=2$/)
  await expect(next).not.toHaveAttribute('href')
})

test('HIY-86 accepts the server page clamp for the latest filtered request', async ({ page }) => {
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/en/works**', async (route) => {
    if (route.request().headers()['rsc'] || new URL(route.request().url()).searchParams.has('_rsc')) await held
    await route.continue().catch(() => {})
  })
  try {
    await page.getByRole('checkbox', { name: 'Figure', exact: true }).check()
    await page.getByRole('link', { name: 'Next page', exact: true }).click({ noWaitAfter: true })
  } finally { release() }
  await expect(page).toHaveURL(/genre=figure.*page=2/)
  await expect(page.locator('[data-works-route]')).toHaveAttribute('data-works-route', '/en/works?genre=figure')
  await expect(page.getByRole('link', { name: 'Page 1', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('link', { name: 'Next page', exact: true })).toHaveAttribute('aria-disabled', 'true')
})

for (const locale of pageLocales) {
  test(`HIY-86 X3 native Go button and Enter preserve effective filters and validate input in ${locale}`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 375, height: 844 }, hasTouch: true })
    const page = await context.newPage()
    try {
      await page.goto(`/${locale}/works?genre=figure&genre=abstract&genre=landscape&sort=title-asc`)
      const input = page.getByRole('textbox', { name: locale === 'zh' ? '跳至页码' : 'Go to Page', exact: true })
      await input.fill('2')
      await page.getByRole('button', { name: locale === 'zh' ? '前往' : 'Go', exact: true }).click()
      await expect(input).toHaveValue('2')
      expect(new URL(page.url()).pathname).toBe(`/${locale}/works`)
      expect(new URL(page.url()).searchParams.getAll('genre')).toEqual(['figure', 'abstract', 'landscape'])
      expect(new URL(page.url()).searchParams.get('sort')).toBe('title-asc')
      await input.fill('0')
      await input.press('Enter')
      await expect(input).toHaveValue('2')
      await input.fill('999999999999999999999999')
      await input.press('Enter')
      await expect(input).toHaveValue('2')
      await page.waitForLoadState('load')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.setViewportSize({ width: 1920, height: 1080 })
      await page.goto(`/${locale}/works?perPage=40&sort=size-desc&genre=figure&genre=abstract&genre=landscape`)
      await input.fill('999')
      await input.press('Enter')
      await expect(input).toHaveValue('1')
      expect(new URL(page.url()).searchParams.get('perPage')).toBe('40')
      expect(new URL(page.url()).searchParams.get('sort')).toBe('size-desc')
    } finally { await context.close() }
  })

  test(`HIY-86 no-JS medium-width masthead occupies document flow in ${locale}`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false })
    const page = await context.newPage()
    try {
      for (const width of [1050, 1100, 1200]) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(`/${locale}/works`)
        const masthead = (await page.locator('[class*=catalogueMasthead]').boundingBox())!
        const first = (await page.locator('[class*=grid] > a').first().boundingBox())!
        expect(first.y).toBeGreaterThanOrEqual(masthead.y + masthead.height)
        expect(masthead.y).toBeGreaterThanOrEqual((await page.locator('header').boundingBox())!.height)
      }
    } finally { await context.close() }
  })

  test(`HIY-86 dates missing from ascending and descending lists stay after the dated work in ${locale}`, async ({ page }) => {
    for (const sort of ['date-asc', 'date-desc']) {
      await page.goto(`/${locale}/works?sort=${sort}`)
      await expect(page.locator('[class*=grid] > a').first()).toHaveAttribute('href', new RegExp(`/${locale}/works/landscape-study\\?`))
    }
  })

  test(`HIY-86 zero and known areas precede missing areas in either sort direction in ${locale}`, async ({ page }) => {
    for (const [sort, slug] of [['size-asc', 'test-pagination-1'], ['size-desc', 'test-pagination-2']]) {
      await page.goto(`/${locale}/works?sort=${sort}`)
      await expect(page.locator('[class*=grid] > a').first()).toHaveAttribute('href', new RegExp(`/${locale}/works/${slug}\\?`))
      await page.getByRole('link', { name: locale === 'zh' ? '下一页' : 'Next page', exact: true }).click()
      await expect(page.locator('[class*=grid] > a[href*="test-pagination-1"], [class*=grid] > a[href*="test-pagination-2"], [class*=grid] > a[href*="test-pagination-3"]')).toHaveCount(0)
    }
  })
}

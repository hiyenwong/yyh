import { expect, test } from '@playwright/test'
import { pageLocales } from './mode'

test('loads prototype artwork, filters works, and preserves filters in the viewer', async ({ page }) => {
  await page.goto('/en')
  const featured = page.getByRole('img', { name: 'Circle', exact: true }).first()
  await expect(featured).toBeVisible()
  await expect.poll(() => featured.evaluate((element) => element instanceof HTMLImageElement && element.naturalWidth))
    .toBeGreaterThan(0)
  await page.getByRole('link', { name: 'Works', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Abstract', exact: true }).check()
  await expect(page).toHaveURL(/genre=abstract/)
  await expect(page.getByRole('link', { name: /Landscape study/ })).toHaveCount(0)
  await page.getByRole('link', { name: /Abstract painting/ }).click()
  await expect(page).toHaveURL(/\/works\/abstract\?.*genre=abstract/)
  await expect(page.getByRole('heading', { name: 'Abstract painting' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(page).not.toHaveURL(/\/works\/abstract\?/)
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/works\?.*genre=abstract/)
})

test('returns an actual 404 for a missing work', async ({ page }) => {
  const response = await page.goto('/en/works/unpublished-example')
  expect(response?.status()).toBe(404)
})

test('returns to the same scroll position after closing an artwork', async ({ page }) => {
  await page.setViewportSize({ width: 540, height: 500 })
  await page.goto('/en/works')
  const work = page.getByRole('link', { name: /Trees/ })
  await work.scrollIntoViewIfNeeded()
  await page.evaluate(() => {
    document.addEventListener('click', () => {
      sessionStorage.setItem('test:previous-scroll', String(window.scrollY))
    }, { capture: true, once: true })
  })
  await work.click()
  await expect(page.getByRole('heading', { name: 'Trees' })).toBeVisible()
  const previousScroll = await page.evaluate(() => Number(sessionStorage.getItem('test:previous-scroll')))
  expect(previousScroll).toBeGreaterThan(300)
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/works$/)
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - previousScroll)).toBeLessThan(5)
})

test('recovers invalid catalogue query bounds and keeps sort/perPage when clearing filters', async ({ page }) => {
  await page.goto('/en/works?genre=abstract&sort=title-asc&perPage=40&page=0&year=invalid')
  await expect(page.getByRole('checkbox', { name: 'Abstract', exact: true })).toBeChecked()
  await expect(page.getByRole('link', { name: /Abstract painting/ })).toBeVisible()

  // All clears filters while keeping sort and perPage.
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(page).toHaveURL(/\/en\/works\?sort=title-asc&perPage=40$/)
  await expect(page.getByRole('checkbox', { name: 'Abstract', exact: true })).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // Clear Filter also clears filters while keeping sort and perPage.
  await page.getByRole('checkbox', { name: 'Figure', exact: true }).check()
  await expect(page).toHaveURL(/genre=figure.*sort=title-asc.*perPage=40/)
  await page.getByRole('link', { name: /Clear Filter/ }).click()
  await expect(page).toHaveURL(/\/en\/works\?sort=title-asc&perPage=40$/)
  await expect(page.getByRole('button', { name: /^Title/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('combobox', { name: 'Artworks per page' })).toHaveValue('40')
})

test('matches MoDao works filters, Years linkage, rapid clicks, focus retention and pagination rules (PROD-05)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en/works')
  const filterForm = page.locator('[data-archive-page=works] form')
  await expect(filterForm.getByText('works search by', { exact: true })).toBeVisible()
  await expect(filterForm.getByRole('link', { name: /Clear Filter/ })).toBeVisible()
  // No visible Apply filters button, no From/To year inputs, no XL, no Unknown, no fabricated medium/support.
  await expect(page.getByRole('button', { name: /Apply filters/i })).toHaveCount(0)
  await expect(page.getByLabel(/From year|To year/i)).toHaveCount(0)
  await expect(filterForm.getByRole('checkbox', { name: 'XL', exact: true })).toHaveCount(0)
  await expect(filterForm.getByRole('checkbox', { name: 'Unknown', exact: true })).toHaveCount(0)
  await expect(filterForm.getByRole('checkbox', { name: 'Acrylic', exact: true })).toHaveCount(0)

  // Present genres, decades, S/M/L are visible.
  await expect(filterForm.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true')
  for (const label of ['Figure', 'Abstract', 'landscape', '70s', '80s', '90s', '00s', '10s', 'S', 'M', 'L']) {
    await expect(filterForm.getByRole('checkbox', { name: label, exact: true })).toBeAttached()
  }

  // Rapid consecutive clicks on genre + decade do not drop the first condition, and keep keyboard focus.
  const landscapeBox = filterForm.getByRole('checkbox', { name: 'landscape', exact: true })
  const eightiesBox = filterForm.getByRole('checkbox', { name: '80s', exact: true })
  await landscapeBox.focus()
  await page.keyboard.press('Space')
  await expect(landscapeBox).toBeFocused()
  await eightiesBox.check()
  await expect(page).toHaveURL(/genre=landscape/)
  await expect(page).toHaveURL(/from=1980&to=1989/)
  await expect(landscapeBox).toBeChecked()
  await expect(eightiesBox).toBeChecked()
  await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText('Total 1 artworks')

  // Years dropdown writes from=1989&to=1989 and clears decade exclusivity.
  const yearsSelect = filterForm.getByRole('combobox', { name: 'Years', exact: true })
  await yearsSelect.selectOption('1989')
  await expect(page).toHaveURL(/from=1989&to=1989/)
  await expect(eightiesBox).not.toBeChecked()

  // Legacy custom year range remains valid and displays in the Years dropdown.
  await page.goto('/en/works?from=1985&to=1995')
  await expect(yearsSelect).toHaveValue('1985-1995')
  await expect(yearsSelect.locator('option:checked')).toHaveText('1985–1995')
  await expect(page.getByRole('navigation', { name: 'Pagination' })).toContainText('Total 1 artworks')

  // Zero results shows only Total 0 artworks.
  await page.goto('/en/works?from=1970&to=1979')
  const pagination = page.getByRole('navigation', { name: 'Pagination' })
  await expect(pagination).toHaveText('Total 0 artworks')
  await expect(pagination.getByRole('combobox')).toHaveCount(0)

  // Sort toggles Date (desc/asc), Title (A-Z only), Size (desc/asc).
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  const dateBtn = page.getByRole('button', { name: /^Date/ })
  await expect(dateBtn).toHaveAttribute('aria-pressed', 'true')
  await dateBtn.click()
  await expect(page).toHaveURL(/sort=date-asc/)
  await page.getByRole('button', { name: 'Title', exact: true }).click()
  await expect(page).toHaveURL(/sort=title-asc/)
  await page.getByRole('button', { name: 'Title', exact: true }).click()
  await expect(page).toHaveURL(/sort=title-asc/)
  await page.getByRole('button', { name: /^Size/ }).click()
  await expect(page).toHaveURL(/sort=size-desc/)
  await page.getByRole('button', { name: /^Size/ }).click()
  await expect(page).toHaveURL(/sort=size-asc/)

  // Per-page 20 / 40 / 60 and Go to Page restore on invalid input.
  const perPage = pagination.getByRole('combobox', { name: 'Artworks per page' })
  await expect(perPage).toHaveValue('20')
  await perPage.selectOption('60')
  await expect(page).toHaveURL(/perPage=60/)
  await filterForm.getByRole('checkbox', { name: 'Abstract', exact: true }).check()
  await expect(page).toHaveURL(/genre=abstract.*perPage=60/)

  const jump = pagination.getByLabel('Go to Page')
  for (const invalid of ['', 'abc', '0', '-1']) {
    await jump.fill(invalid)
    await jump.press('Enter')
    await expect(jump).toHaveValue('1')
  }
  await jump.fill('99')
  await jump.press('Enter')
  await expect(jump).toHaveValue('1')
})

test('does not resurrect stale optimistic filters after navigating back via header Works link', async ({ page }) => {
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  const abstractBox = page.getByRole('checkbox', { name: 'Abstract', exact: true })
  const figureBox = page.getByRole('checkbox', { name: 'Figure', exact: true })
  await abstractBox.check()
  await expect(page).toHaveURL(/genre=abstract/)
  await expect(abstractBox).toBeChecked()

  // Navigate back to clean /en/works via top header Works link (ABA syncKey transition).
  await page.getByRole('banner').getByRole('link', { name: 'Works', exact: true }).click()
  await expect(page).toHaveURL(/\/en\/works$/)
  await expect(abstractBox).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // Next filter click must NOT replay the old Abstract filter.
  await figureBox.check()
  await expect(page).toHaveURL(/\/en\/works\?genre=figure$/)
  await expect(figureBox).toBeChecked()
  await expect(abstractBox).not.toBeChecked()
})

test('switches sort and preserves active sort on noscript submit when JavaScript is disabled', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  try {
    await page.goto('/en/works?sort=title-asc')
    await expect(page.getByRole('button', { name: 'Title', exact: true })).toHaveAttribute('aria-pressed', 'true')

    // Clicking Size while sort=title-asc is active must switch to size-desc without duplicate sort sticking on title-asc.
    await page.getByRole('button', { name: /^Size/ }).click()
    await expect(page).toHaveURL(/sort=size-desc/)
    expect(new URL(page.url()).searchParams.getAll('sort')).toEqual(['size-desc'])
    await expect(page.getByRole('button', { name: /^Size/ })).toHaveAttribute('aria-pressed', 'true')

    // Clicking Size again toggles to size-asc.
    await page.getByRole('button', { name: /^Size/ }).click()
    await expect(page).toHaveURL(/sort=size-asc/)
    expect(new URL(page.url()).searchParams.getAll('sort')).toEqual(['size-asc'])

    // Applying a filter via the <noscript> submit button preserves the current non-default sort.
    await page.getByRole('checkbox', { name: 'Abstract', exact: true }).check()
    await page.getByRole('button', { name: 'Apply filters', exact: true }).click()
    await expect(page).toHaveURL(/genre=abstract/)
    await expect(page).toHaveURL(/sort=size-asc/)
    expect(new URL(page.url()).searchParams.getAll('sort')).toEqual(['size-asc'])
    await expect(page.getByRole('checkbox', { name: 'Abstract', exact: true })).toBeChecked()
  } finally {
    await context.close()
  }
})

test('restores scroll position after closing an artwork opened from a non-canonical query order', async ({ page }) => {
  await page.setViewportSize({ width: 540, height: 500 })
  await page.goto('/en/works?sort=title-asc&genre=abstract', { waitUntil: 'networkidle' })
  const work = page.getByRole('link', { name: /Multicolored abstraction/ })
  await work.scrollIntoViewIfNeeded()
  await page.evaluate(() => {
    document.addEventListener('click', () => {
      sessionStorage.setItem('test:previous-scroll', String(window.scrollY))
    }, { capture: true, once: true })
  })
  await work.click()
  await expect(page.getByRole('heading', { name: 'Multicolored abstraction' })).toBeVisible()
  const previousScroll = await page.evaluate(() => Number(sessionStorage.getItem('test:previous-scroll')))
  expect(previousScroll).toBeGreaterThan(200)
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/en\/works\?sort=title-asc&genre=abstract$/)
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - previousScroll)).toBeLessThan(5)
})

test('preserves concurrent filter and perPage updates under slow 2s RSC responses (QA-01)', async ({ page }) => {
  test.setTimeout(30_000)
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  await page.route('**/en/works**', async (route) => {
    const request = route.request()
    const isRsc = Boolean(request.headers()['rsc']) || new URL(request.url()).searchParams.has('_rsc')
    if (isRsc) await new Promise((resolve) => setTimeout(resolve, 2000))
    await route.continue().catch(() => {})
  })

  const figureBox = page.getByRole('checkbox', { name: 'Figure', exact: true })
  const abstractBox = page.getByRole('checkbox', { name: 'Abstract', exact: true })
  const perPage = page.getByRole('combobox', { name: 'Artworks per page' })

  // Check Figure then immediately switch perPage to 40 before RSC returns.
  await figureBox.check()
  await perPage.selectOption('40')
  await expect(page).toHaveURL(/genre=figure.*perPage=40|perPage=40.*genre=figure/, { timeout: 10_000 })
  await expect(figureBox).toBeChecked()
  await expect(perPage).toHaveValue('40')

  // Switch perPage to 60 then immediately check Abstract before RSC returns.
  await perPage.selectOption('60')
  await abstractBox.check()
  await expect(page).toHaveURL(/genre=abstract/, { timeout: 10_000 })
  await expect(page).toHaveURL(/genre=figure/, { timeout: 10_000 })
  await expect(page).toHaveURL(/perPage=60/, { timeout: 10_000 })
  await expect(abstractBox).toBeChecked()
  await expect(figureBox).toBeChecked()
  await expect(perPage).toHaveValue('60')
})

test('invalidates in-flight optimistic filter when clicking header Works link during slow response (QA-02)', async ({ page }) => {
  test.setTimeout(30_000)
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  await page.route('**/en/works**', async (route) => {
    const request = route.request()
    const isRsc = Boolean(request.headers()['rsc']) || new URL(request.url()).searchParams.has('_rsc')
    if (isRsc) await new Promise((resolve) => setTimeout(resolve, 1500))
    await route.continue().catch(() => {})
  })

  const abstractBox = page.getByRole('checkbox', { name: 'Abstract', exact: true })
  const figureBox = page.getByRole('checkbox', { name: 'Figure', exact: true })
  await abstractBox.check()
  await expect(abstractBox).toBeChecked()

  // Click header Works before the 1.5s RSC response settles.
  await page.getByRole('banner').getByRole('link', { name: 'Works', exact: true }).click()
  await expect(abstractBox).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true')
  // Wait beyond the delayed RSC timeout to confirm Abstract is not resurrected.
  await page.waitForTimeout(2000)
  await expect(page).toHaveURL(/\/en\/works$/)
  await expect(abstractBox).not.toBeChecked()

  // Next filter click must produce ONLY genre=figure, not genre=abstract&genre=figure.
  await figureBox.check()
  await expect(page).toHaveURL(/\/en\/works\?genre=figure$/, { timeout: 10_000 })
  await expect(figureBox).toBeChecked()
  await expect(abstractBox).not.toBeChecked()
})

test('exposes mobile Go to Page confirm button and enterkeyhint without horizontal overflow (QA-03)', async ({ page }) => {
  for (const [locale, goLabel] of ([['en', 'Go'], ['zh', '前往']] as const).filter(([locale]) => pageLocales.some((shown) => shown === locale))) {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(`/${locale}/works`)
    const pagination = page.getByRole('navigation', { name: locale === 'zh' ? '分页' : 'Pagination' })
    const jump = pagination.locator('#works-go-to-page')
    const goButton = pagination.getByRole('button', { name: goLabel, exact: true })
    await expect(jump).toHaveAttribute('enterkeyhint', 'go')
    await expect(goButton).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, `${locale} at 375px`).toBeLessThanOrEqual(0)
    await jump.fill('0')
    await goButton.click()
    await expect(jump).toHaveValue('1')
  }
})

test('allows modifier and middle clicks on Clear Filter to open a new tab without mutating current filters (QA-04)', async ({ context, page }) => {
  await page.goto('/en/works?genre=abstract&sort=title-asc', { waitUntil: 'networkidle' })
  const clearLink = page.getByRole('link', { name: /Clear Filter/ })
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    clearLink.click({ modifiers: [modifier] }),
  ])
  await popup.waitForLoadState('domcontentloaded')
  await expect(popup).toHaveURL(/\/en\/works\?sort=title-asc$/)
  await popup.close()

  // Current tab retains its filter state untouched.
  await expect(page).toHaveURL(/\/en\/works\?genre=abstract&sort=title-asc$/)
  await expect(page.getByRole('checkbox', { name: 'Abstract', exact: true })).toBeChecked()
})

test('switches decades and overrides an active year when JavaScript is disabled (QA-05)', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  try {
    // Active 80s -> check 90s -> Apply filters switches to 90s.
    await page.goto('/en/works?from=1980&to=1989')
    await expect(page.getByRole('checkbox', { name: '80s', exact: true })).toBeChecked()
    await page.getByRole('checkbox', { name: '90s', exact: true }).check()
    await page.getByRole('button', { name: 'Apply filters', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '90s', exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '80s', exact: true })).not.toBeChecked()

    // Active 90s -> check 70s (earlier in DOM) -> Apply filters switches to 70s.
    await page.getByRole('checkbox', { name: '70s', exact: true }).check()
    await page.getByRole('button', { name: 'Apply filters', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '70s', exact: true })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '90s', exact: true })).not.toBeChecked()

    // Active single year 1989 -> check 90s -> Apply filters switches to 90s and clears year select.
    await page.goto('/en/works?from=1989&to=1989')
    await expect(page.getByRole('combobox', { name: 'Years', exact: true })).toHaveValue('1989')
    await page.getByRole('checkbox', { name: '90s', exact: true }).check()
    await page.getByRole('button', { name: 'Apply filters', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: '90s', exact: true })).toBeChecked()
    await expect(page.getByRole('combobox', { name: 'Years', exact: true })).toHaveValue('')
  } finally {
    await context.close()
  }
})

test('restores scroll position after closing an artwork opened from out-of-bounds ?page=99 (QA-06)', async ({ page }) => {
  await page.setViewportSize({ width: 540, height: 500 })
  await page.goto('/en/works?page=99', { waitUntil: 'networkidle' })
  const work = page.getByRole('link', { name: /Trees/ })
  await work.scrollIntoViewIfNeeded()
  await page.evaluate(() => {
    document.addEventListener('click', () => {
      sessionStorage.setItem('test:previous-scroll', String(window.scrollY))
    }, { capture: true, once: true })
  })
  await work.click()
  await expect(page.getByRole('heading', { name: 'Trees' })).toBeVisible()
  const previousScroll = await page.evaluate(() => Number(sessionStorage.getItem('test:previous-scroll')))
  expect(previousScroll).toBeGreaterThan(300)
  await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/en\/works$/)
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - previousScroll)).toBeLessThan(5)
})

test('consistently restores desktop scroll position without sticky-header offset drift across repeated returns (QA-07)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto('/en/works?sort=title-asc', { waitUntil: 'networkidle' })
  const work = page.getByRole('link', { name: /Trees/ })
  for (let round = 1; round <= 5; round++) {
    await work.scrollIntoViewIfNeeded()
    const before = await page.evaluate(() => window.scrollY)
    expect(before, `round ${round}`).toBeGreaterThan(200)
    await work.click()
    await expect(page.getByRole('heading', { name: 'Trees' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Artwork navigation' })).toHaveAttribute('data-keyboard-ready', 'true')
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/en\/works\?sort=title-asc$/)
    await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThan(5)
    // Wait two frames to ensure post-commit ResizeObserver never pulls scroll up by one header height.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    const settled = await page.evaluate(() => window.scrollY)
    expect(Math.abs(settled - before), `round ${round} settled`).toBeLessThan(5)
  }
})

test('scrolls back to top on desktop sort/filter and on perPage change across desktop and 375px viewports', async ({ page }) => {
  // Desktop (>= 1050px): scroll down then click Size -> scrolls back to top.
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  await page.evaluate(() => window.scrollTo(0, 600))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300)
  await page.getByRole('button', { name: /^Size/ }).click()
  await expect(page).toHaveURL(/sort=size-desc/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5)

  // Desktop (>= 1050px): scroll down then filter (Abstract) and Clear Filter -> scrolls back to top.
  await page.evaluate(() => window.scrollTo(0, 600))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300)
  await page.getByRole('checkbox', { name: 'Abstract', exact: true }).check()
  await expect(page).toHaveURL(/genre=abstract/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5)

  await page.evaluate(() => window.scrollTo(0, 500))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200)
  await page.getByRole('link', { name: /Clear Filter/ }).click()
  await expect(page).not.toHaveURL(/genre=abstract/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5)

  // Desktop (>= 1050px): scroll down then change perPage -> scrolls back to top.
  await page.evaluate(() => window.scrollTo(0, 600))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300)
  await page.getByRole('combobox', { name: 'Artworks per page' }).selectOption('40')
  await expect(page).toHaveURL(/perPage=40/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5)

  // Mobile (375px): scroll down then change perPage -> scrolls back to top.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  await page.evaluate(() => window.scrollTo(0, 700))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400)
  await page.getByRole('combobox', { name: 'Artworks per page' }).selectOption('40')
  await expect(page).toHaveURL(/perPage=40/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(5)

  // Mobile (< 1050px): sorting keeps scroll: false (does not jump to top).
  await page.evaluate(() => window.scrollTo(0, 180))
  const mobileBeforeSort = await page.evaluate(() => window.scrollY)
  expect(mobileBeforeSort).toBeGreaterThan(100)
  await page.getByRole('button', { name: /^Size/ }).click()
  await expect(page).toHaveURL(/sort=size-desc/)
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const mobileAfterSort = await page.evaluate(() => window.scrollY)
  expect(Math.abs(mobileAfterSort - mobileBeforeSort)).toBeLessThan(5)
})

import { expect, test } from '@playwright/test'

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

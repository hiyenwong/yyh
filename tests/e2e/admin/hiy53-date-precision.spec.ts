import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { createMfaApiContext, enrollAndSignInNewUser, signInPageWithMfaSession } from './mfa-helpers'

async function setUiLang(page: Page, lang: 'en' | 'zh') {
  const select = page.getByLabel(/界面语言|Interface language/)
  await expect(select).toBeVisible()
  await select.selectOption(lang)
  await expect(page.locator('html')).toHaveAttribute('lang', lang)
}

async function assertNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

function dateFieldOf(page: Page) {
  const host = page.locator('[data-published-at-field]')
  const radiogroup = host.getByRole('radiogroup')
  const input = host.locator('#field-publishedAt')
  const error = host.getByRole('alert')
  const note = host.locator('[aria-live="polite"]')
  const clearBtn = host.locator('button[type="button"]')
  const radio = (value: 'year' | 'month' | 'day') => host.locator(`input[type="radio"][value="${value}"]`)
  const radioLabel = (value: 'year' | 'month' | 'day') => host.locator(`label:has(input[type="radio"][value="${value}"])`)
  return { host, radiogroup, input, error, note, clearBtn, radio, radioLabel }
}

test('create, edit, normalize, and reopen all 3 precisions on Articles & Publications + State 19 list cell', async ({ cms, page, baseURL, browserName }) => {
  test.setTimeout(120_000)
  const tag = `hiy53-${browserName}-crud`
  await signInPageWithMfaSession(page, 'editor', baseURL!)
  await page.setViewportSize({ width: 1440, height: 1000 })

  // 1. Articles: create with year (full-width input normalization), reopen, edit to month, edit to day.
  await page.goto('/admin/collections/articles/create?locale=zh')
  await setUiLang(page, 'zh')
  await page.locator('#field-title').fill(`${tag}-文章`)

  const df = dateFieldOf(page)
  await expect(df.radio('day')).toBeChecked()
  await df.radioLabel('year').click()
  await expect(df.radio('year')).toBeChecked()
  await df.input.fill('２００４')
  await df.input.press('Enter')
  await expect(df.input).toHaveValue('2004')
  await expect(df.host).toContainText('发布后，年表和搜索结果显示为 2004')

  await page.locator('#action-save-draft').click()
  await expect(page).toHaveURL(/\/admin\/collections\/articles\/\d+/)
  const articleId = Number(new URL(page.url()).pathname.split('/').pop())

  await expect.poll(async () => (await cms.request.get(`/api/articles/${articleId}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' })

  await page.reload()
  await expect(df.input).toHaveValue('2004')
  await expect(df.radio('year')).toBeChecked()

  // Edit to month with Chinese separator normalization.
  await df.radioLabel('month').click()
  await df.input.fill('2004年6月')
  await df.input.press('Enter')
  await expect(df.input).toHaveValue('2004-06')
  await page.locator('#action-save-draft').click()
  await expect.poll(async () => (await cms.request.get(`/api/articles/${articleId}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2004-06-01T00:00:00.000Z', publishedAtPrecision: 'month' })

  await page.reload()
  await expect(df.input).toHaveValue('2004-06')
  await expect(df.radio('month')).toBeChecked()

  // Edit to day with compact 8-digit normalization.
  await df.radioLabel('day').click()
  await df.input.fill('20040618')
  await df.input.press('Enter')
  await expect(df.input).toHaveValue('2004-06-18')
  await page.locator('#action-save-draft').click()
  await expect.poll(async () => (await cms.request.get(`/api/articles/${articleId}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2004-06-18T00:00:00.000Z', publishedAtPrecision: 'day' })

  // 2. Publications: create with month (slash normalization), then coarsen to year (State 07 truncation note clears after save).
  await page.goto('/admin/collections/publications/create?locale=zh')
  await page.locator('#field-title').fill(`${tag}-出版物`)
  await df.radioLabel('month').click()
  await df.input.fill('2016/6')
  await df.input.press('Enter')
  await expect(df.input).toHaveValue('2016-06')
  await page.locator('#action-save-draft').click()
  await expect(page).toHaveURL(/\/admin\/collections\/publications\/\d+/)
  const pubId = Number(new URL(page.url()).pathname.split('/').pop())

  await expect.poll(async () => (await cms.request.get(`/api/publications/${pubId}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2016-06-01T00:00:00.000Z', publishedAtPrecision: 'month' })

  await page.reload()
  await expect(df.input).toHaveValue('2016-06')
  await df.radioLabel('year').click()
  await expect(df.input).toHaveValue('2016')
  await expect(df.note).toContainText('保存后只保留 2016')
  await page.locator('#action-save-draft').click()
  await expect.poll(async () => (await cms.request.get(`/api/publications/${pubId}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2016-01-01T00:00:00.000Z', publishedAtPrecision: 'year' })
  // State 07 note disappears once saved.
  await expect(df.note).toHaveText('')

  // 3. State 19: List custom cell shows formatted precision dates and localized empty label ("未填写" / "Not set").
  await cms.create('articles', { slug: `${tag}-undated-art`, title: `${tag}-无日期文章` }, '?draft=true&locale=zh')
  await cms.create('publications', { slug: `${tag}-undated-pub`, title: `${tag}-无日期出版物` }, '?draft=true&locale=zh')

  await page.goto('/admin/collections/articles?locale=zh')
  await expect(page.locator('table tbody tr', { hasText: `${tag}-文章` })).toContainText('2004-06-18')
  await expect(page.locator('table tbody tr', { hasText: `${tag}-无日期文章` })).toContainText('未填写')

  await page.goto('/admin/collections/publications?locale=zh')
  await expect(page.locator('table tbody tr', { hasText: `${tag}-出版物` })).toContainText('2016')
  await expect(page.locator('table tbody tr', { hasText: `${tag}-出版物` })).not.toContainText('2016-01-01')
  await expect(page.locator('table tbody tr', { hasText: `${tag}-无日期出版物` })).toContainText('未填写')

  await setUiLang(page, 'en')
  await expect(page.locator('table tbody tr', { hasText: `${tag}-无日期出版物` })).toContainText('Not set')
})

test('legacy 12:00Z opens clean and round-trips with zero newer draft in both Asia/Shanghai and America/Los_Angeles', async ({ cms, browser, baseURL, browserName }) => {
  test.setTimeout(120_000)
  const tag = `hiy53-${browserName}-tz`
  const fullId = await cms.publish('articles', { title: `${tag} Legacy Full`, publishedAt: '2004-06-18T12:00:00.000Z' }, `${tag} 旧完整日期`)
  const jan1Id = await cms.publish('articles', { title: `${tag} Legacy Jan1`, publishedAt: '2004-01-01T12:00:00.000Z' }, `${tag} 旧一月一日`)

  for (const timezoneId of ['Asia/Shanghai', 'America/Los_Angeles'] as const) {
    const context = await browser.newContext({ baseURL: baseURL!, timezoneId, viewport: { width: 1440, height: 1000 } })
    const page = await context.newPage()
    try {
      await signInPageWithMfaSession(page, 'editor', baseURL!)
      await page.goto(`/admin/collections/articles/${fullId}?locale=zh`)
      await setUiLang(page, 'en')

      const df = dateFieldOf(page)
      // Must show 2004-06-18 in both UTC+8 and UTC-8, NOT dirty on open.
      await expect(df.input).toHaveValue('2004-06-18')
      await expect(df.radio('day')).toBeChecked()
      await expect(page.locator('#action-save-draft')).toBeDisabled()

      // Switch day -> year (State 07 cut note), then back year -> day -> exact original values restored!
      await df.radioLabel('year').click()
      await expect(df.input).toHaveValue('2004')
      await expect(df.note).toContainText('Saving keeps only 2004 and replaces 2004-06-18')
      await df.radioLabel('day').click()
      await expect(df.input).toHaveValue('2004-06-18')
      await expect(df.note).toHaveText('')

      // Even if saved after round-trip, server preserves 12:00Z + null precision -> NO "newer draft".
      await page.locator('#action-save-draft').click()
      await expect.poll(async () => (await cms.request.get(`/api/articles/${fullId}?draft=true&locale=zh`)).json())
        .toMatchObject({ publishedAt: '2004-06-18T12:00:00.000Z', publishedAtPrecision: null })
      const langStatus = await (await cms.request.get(`/api/articles/${fullId}/languages`)).json() as {
        languages: { zh: { hasChanges: boolean }; en: { hasChanges: boolean } }
      }
      expect(langStatus.languages.zh.hasChanges).toBe(false)
      expect(langStatus.languages.en.hasChanges).toBe(false)

      // State 06: legacy 2004-01-01 shows Jan 1 reminder without repeating the display-result hint.
      await page.goto(`/admin/collections/articles/${jan1Id}?locale=zh`)
      await expect(df.input).toHaveValue('2004-01-01')
      await expect(df.note).toContainText('If only the year is known, choose “Year”.')
      await expect(df.host).not.toContainText('Once published, the timeline and search results show 2004-01-01')
    } finally {
      await context.close()
    }
  }
})

test('errors, State 12 toast label, State 14 clear/restore, and State 22 publish invalid guard', async ({ cms, page, baseURL, browserName }) => {
  test.setTimeout(120_000)
  const tag = `hiy53-${browserName}-err`
  const id = await cms.create('articles', { title: `${tag}-错误校验`, publishedAt: '2004', publishedAtPrecision: 'year' }, '?draft=true&locale=zh')

  await signInPageWithMfaSession(page, 'editor', baseURL!)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await setUiLang(page, 'zh')

  const df = dateFieldOf(page)
  await expect(df.input).toHaveValue('2004')
  await expect(df.radio('year')).toBeChecked()

  // State 08 -> State 09: refine year -> day shows polite fill prompt first (no premature error, even on WebKit!).
  await df.radioLabel('day').click()
  await expect(df.input).toHaveValue('2004')
  await expect(df.error).toHaveText('')
  await expect(df.note).toContainText('请补上缺少的月或日')

  // State 22: clicking "Publish…" while invalid blocks modal, shows error, and focuses input.
  await page.locator('#action-save').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(df.error).toContainText('还缺月或日')
  await expect(df.input).toBeFocused()

  // State 10 / 11 / 12: invalid dates rejected with HTTP 400, toast shows "发布日期" (not "publishedAt"), input preserved.
  const invalidCases: { precision: 'year' | 'month' | 'day'; raw: string; expectedErr: string }[] = [
    { precision: 'day', raw: '2004-02-30', expectedErr: '没有这个日期' },
    { precision: 'month', raw: '2016-13', expectedErr: '没有这个月份' },
    { precision: 'year', raw: '2004-01-01', expectedErr: '精度是“年”' },
    { precision: 'month', raw: '2004-06-01', expectedErr: '精度是“年月”' },
  ]
  for (const item of invalidCases) {
    await df.radioLabel(item.precision).click()
    await df.input.fill(item.raw)
    const responsePromise = page.waitForResponse((res) => res.url().includes(`/api/articles/${id}`) && res.request().method() === 'PATCH')
    await page.locator('#action-save-draft').click()
    const res = await responsePromise
    expect(res.status()).toBe(400)
    await expect(df.input).toHaveValue(item.raw)
    await expect(df.error).toContainText(item.expectedErr)
    // Verify toast names the human field label, not raw "publishedAt".
    await expect(page.locator('[data-sonner-toast]').last()).toContainText('发布日期')
    await expect(page.locator('[data-sonner-toast]').last()).not.toContainText('publishedAt')
  }
  // Draft in DB must remain untouched ("2004", "year").
  expect(await (await cms.request.get(`/api/articles/${id}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' })

  // State 14: Clear -> Restore -> Clear -> Save.
  await df.radioLabel('month').click()
  await df.input.fill('2016-06')
  await df.input.press('Enter')
  await page.locator('#action-save-draft').click()
  await expect.poll(async () => (await cms.request.get(`/api/articles/${id}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2016-06-01T00:00:00.000Z', publishedAtPrecision: 'month' })

  await df.clearBtn.click()
  await expect(df.input).toHaveValue('')
  await expect(df.note).toContainText('已清除 2016-06，保存后生效。')
  await expect(df.clearBtn).toHaveText('恢复')

  // Restore before save brings 2016-06 back.
  await df.clearBtn.click()
  await expect(df.input).toHaveValue('2016-06')
  await expect(df.note).toHaveText('')

  // Clear again and save -> both publishedAt and publishedAtPrecision cleared in DB, note & button gone.
  await df.clearBtn.click()
  await page.locator('#action-save-draft').click()
  await expect.poll(async () => (await cms.request.get(`/api/articles/${id}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: null, publishedAtPrecision: null })
  await expect(df.note).toHaveText('')
  await expect(df.clearBtn).toBeHidden()
})

test('State 13 non-date save failure (offline & 401 auth expiry) preserves changes and recovers on retry', async ({ cms, page, baseURL, browserName }) => {
  test.setTimeout(90_000)
  const tag = `hiy53-${browserName}-s13`
  const id = await cms.create('articles', { title: `${tag}-断网重试`, publishedAt: '2004', publishedAtPrecision: 'year' }, '?draft=true&locale=zh')

  await signInPageWithMfaSession(page, 'editor', baseURL!)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await setUiLang(page, 'zh')

  const df = dateFieldOf(page)
  await df.radioLabel('month').click()
  await df.input.fill('2005-03')
  await df.input.press('Enter')

  // 1. Offline network abort.
  await page.route(`**/api/articles/${id}*`, (route) => {
    if (route.request().method() === 'PATCH') return route.abort('failed')
    return route.continue()
  })
  await page.locator('#action-save-draft').click()
  await expect(df.note).toContainText('这次没有保存，页面上的修改还在。请重试。')
  await expect(df.input).toHaveValue('2005-03')
  await expect(page.locator('#action-save-draft')).toBeEnabled()
  await page.unroute(`**/api/articles/${id}*`)

  // 2. Auth expiry (401 Unauthorized) in English UI.
  await setUiLang(page, 'en')
  await page.route(`**/api/articles/${id}*`, (route) => {
    if (route.request().method() === 'PATCH') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'You are not allowed to perform this action.' }] }) })
    }
    return route.continue()
  })
  await page.locator('#action-save-draft').click()
  await expect(df.note).toContainText('This was not saved. Your changes are still on this page. Try again.')
  await expect(df.input).toHaveValue('2005-03')
  await expect(page.locator('#action-save-draft')).toBeEnabled()
  await page.unroute(`**/api/articles/${id}*`)

  // 3. Retry succeeds -> State 13 message disappears and DB updates.
  await page.locator('#action-save-draft').click()
  await expect.poll(async () => (await cms.request.get(`/api/articles/${id}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2005-03-01T00:00:00.000Z', publishedAtPrecision: 'month' })
  await expect(df.note).toHaveText('')
})

test('State 18 HIY-48 read-only displays single line precision text with light-gray bg and dark text', async ({ cms, page, playwright, baseURL, browserName }) => {
  test.setTimeout(90_000)
  const adminReq = await createMfaApiContext(playwright, baseURL!, 'admin')
  try {
    const email = `hiy53-ro-${browserName}@example.test`
    const password = 'hiy53-ro-local-password'
    const res = await adminReq.post('/api/users', {
      headers: cms.headers,
      data: { email, newPassword: password, role: 'editor', assignedCollections: ['exhibitions'] },
    })
    expect(res.ok(), await res.text()).toBeTruthy()

    const articleId = await cms.publish(
      'articles',
      { title: `HIY53 RO ${browserName}`, publishedAt: '2004', publishedAtPrecision: 'year' },
      `HIY53 只读 ${browserName}`,
    )

    await enrollAndSignInNewUser(page, baseURL!, email, password)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/admin/collections/articles/${articleId}?locale=zh`)
    await setUiLang(page, 'zh')

    const roInput = page.locator('#field-publishedAt')
    await expect(roInput).toBeDisabled()
    await expect(roInput).toHaveValue('2004（精确到年）')
    await expect(page.locator('[data-published-at-field]')).toHaveCount(0)

    // Verify light-gray background & dark text (opacity 1).
    const style = await roInput.evaluate((el) => {
      const cs = getComputedStyle(el)
      return { opacity: Number(cs.opacity), color: cs.color, bg: cs.backgroundColor }
    })
    expect(style.opacity).toBe(1)
    expect(style.color).not.toBe(style.bg)

    await setUiLang(page, 'en')
    await expect(roInput).toHaveValue('2004 (Year only)')
  } finally {
    await adminReq.dispose()
  }
})

test('Director Condition 2: 320px/390px/1440px zero overflow + full keyboard & ARIA walkthrough', async ({ cms, page, baseURL, browserName }) => {
  test.setTimeout(120_000)
  const tag = `hiy53-${browserName}-a11y`
  const id = await cms.create('articles', { title: `${tag}-键盘无障碍` }, '?draft=true&locale=zh')

  await signInPageWithMfaSession(page, 'editor', baseURL!)
  await page.goto(`/admin/collections/articles/${id}?locale=zh`)
  await setUiLang(page, 'en')

  const df = dateFieldOf(page)

  // Verify ARIA structure and always-mounted live regions (never display: none).
  await expect(df.radiogroup).toBeVisible()
  await expect(df.radiogroup.locator('input[type="radio"]')).toHaveCount(3)
  await expect(df.error).toHaveAttribute('aria-live', 'assertive')
  await expect(df.note).toHaveAttribute('aria-live', 'polite')
  expect(await df.error.evaluate((el) => getComputedStyle(el).display)).not.toBe('none')
  expect(await df.note.evaluate((el) => getComputedStyle(el).display)).not.toBe('none')

  // Responsive check across 1440px, 390px, and 320px in both EN and ZH (zero horizontal overflow).
  for (const lang of ['en', 'zh'] as const) {
    await setUiLang(page, lang)
    for (const width of [1440, 390, 320] as const) {
      await page.setViewportSize({ width, height: 900 })
      await df.host.scrollIntoViewIfNeeded()
      await assertNoHorizontalOverflow(page)
      if (width <= 390) {
        // Container query (<480px): 16px input font-size and stacked 3-equal-column precision row.
        const metrics = await df.host.evaluate((host) => {
          const input = host.querySelector('#field-publishedAt') as HTMLInputElement
          const precision = host.querySelector('[role="radiogroup"]') as HTMLElement
          return {
            fontSize: parseFloat(getComputedStyle(input).fontSize),
            precisionBottom: precision.getBoundingClientRect().bottom,
            inputTop: input.getBoundingClientRect().top,
          }
        })
        expect(metrics.fontSize).toBeGreaterThanOrEqual(16)
        expect(metrics.inputTop).toBeGreaterThanOrEqual(metrics.precisionBottom - 1)
      }
    }
  }

  // Full keyboard walkthrough (Acceptance Criterion #5 + select precision -> input -> error -> fix -> save).
  await page.setViewportSize({ width: 1440, height: 1000 })
  await setUiLang(page, 'en')
  await df.radio('day').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(df.radio('month')).toBeChecked()
  await page.keyboard.press('ArrowLeft')
  await expect(df.radio('year')).toBeChecked()

  // Type full date while in Year precision -> trigger State 11 error -> arrow right through Month to Full date without losing day 18!
  await df.input.focus()
  await page.keyboard.type('2004-06-18')
  await page.keyboard.press('Enter')
  await expect(df.error).toContainText('The precision is “Year”')
  await expect(df.input).toHaveAttribute('aria-invalid', 'true')

  await df.radio('year').focus()
  await page.keyboard.press('ArrowRight')
  await expect(df.radio('month')).toBeChecked()
  await expect(df.input).toHaveValue('2004-06')
  await expect(df.error).toHaveText('')

  await page.keyboard.press('ArrowRight')
  await expect(df.radio('day')).toBeChecked()
  await expect(df.input).toHaveValue('2004-06-18')
  await expect(df.error).toHaveText('')
  await expect(df.input).toHaveAttribute('aria-invalid', 'false')

  await page.locator('#action-save-draft').click()
  await expect.poll(async () => (await cms.request.get(`/api/articles/${id}?draft=true&locale=zh`)).json())
    .toMatchObject({ publishedAt: '2004-06-18T00:00:00.000Z', publishedAtPrecision: 'day' })
})

test('public site, /api/timeline, /api/search, related publications, and JSON-LD have zero 01-01 leakage', async ({ cms, page, browserName }) => {
  test.setTimeout(90_000)
  const tag = `hiy53pub${browserName}`
  const plate = await cms.upload(`${tag}-plate.webp`, `${tag} plate`)

  const artYearSlug = `${tag}-art-year`
  const pubYearSlug = `${tag}-pub-year`
  const pubMonthSlug = `${tag}-pub-month`
  const workSlug = `${tag}-work`

  await cms.publish('articles', { slug: artYearSlug, title: `${tag} Art Year`, publishedAt: '2004', publishedAtPrecision: 'year' }, `${tag} 年份文章`)
  const pubYearId = await cms.publish('publications', { slug: pubYearSlug, title: `${tag} Pub Year`, publisher: 'Archive Press', publishedAt: '2004', publishedAtPrecision: 'year' }, `${tag} 年份出版物`)
  await cms.publish('publications', { slug: pubMonthSlug, title: `${tag} Pub Month`, publisher: 'Archive Press', publishedAt: '2004-06', publishedAtPrecision: 'month' }, `${tag} 年月出版物`)
  await cms.publish('artworks', { slug: workSlug, title: `${tag} Work`, images: [plate], relatedPublications: [pubYearId] }, `${tag} 作品`)

  // 1. Article detail & JSON-LD datePublished === "2004" (zero 2004-01-01).
  await page.goto(`/en/articles/${artYearSlug}`)
  await expect(page.getByRole('heading', { name: `${tag} Art Year` })).toBeVisible()
  const artJsonLd = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent() ?? '{}') as { datePublished?: string }
  expect(artJsonLd.datePublished).toBe('2004')
  expect(await page.content()).not.toContain('2004-01-01')

  // 2. Publication detail (year & month) & JSON-LD.
  await page.goto(`/en/publications/${pubYearSlug}`)
  await expect(page.getByText('Published: 2004')).toBeVisible()
  const pubYearJsonLd = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent() ?? '{}') as { datePublished?: string }
  expect(pubYearJsonLd.datePublished).toBe('2004')
  expect(await page.content()).not.toContain('2004-01-01')

  await page.goto(`/en/publications/${pubMonthSlug}`)
  await expect(page.getByText('Published: 2004-06')).toBeVisible()
  const pubMonthJsonLd = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent() ?? '{}') as { datePublished?: string }
  expect(pubMonthJsonLd.datePublished).toBe('2004-06')
  expect(await page.content()).not.toContain('2004-06-01')

  // 3. Artwork detail related publications: zero 2004-01-01 leakage.
  await page.goto(`/en/works/${workSlug}`)
  await expect(page.getByRole('link', { name: new RegExp(`${tag} Pub Year.*2004`) })).toBeVisible()
  expect(await page.content()).not.toContain('2004-01-01')

  // 4. Public /api/timeline & /api/search: exact precision, zero 01-01 leakage.
  const timelineRes = await page.request.get('/api/timeline?locale=en&types=article,publication&from=2004&to=2004')
  expect(timelineRes.ok()).toBe(true)
  const timelineData = await timelineRes.json() as { year: number; entries: { title: string; dateValue: string }[] }[]
  const row2004 = timelineData.find((r) => r.year === 2004)?.entries ?? []
  expect(row2004.find((e) => e.title === `${tag} Art Year`)?.dateValue).toBe('2004')
  expect(row2004.find((e) => e.title === `${tag} Pub Year`)?.dateValue).toBe('2004')
  expect(row2004.find((e) => e.title === `${tag} Pub Month`)?.dateValue).toBe('2004-06')

  const searchRes = await page.request.get(`/api/search?locale=en&q=${encodeURIComponent(tag)}`)
  expect(searchRes.ok()).toBe(true)
  const searchText = await searchRes.text()
  expect(searchText).not.toContain('2004-01-01')
  expect(searchText).not.toContain('2004-06-01')
  const searchData = JSON.parse(searchText) as { docs: { title: string; date: string }[] }
  expect(searchData.docs.find((d) => d.title === `${tag} Art Year`)?.date).toBe('2004')
  expect(searchData.docs.find((d) => d.title === `${tag} Pub Year`)?.date).toBe('2004')
  expect(searchData.docs.find((d) => d.title === `${tag} Pub Month`)?.date).toBe('2004-06')
})

test('Publish modal SharedChanges merges publishedAt+precision in UTC with zero 01/01 drift under Asia/Shanghai and America/Los_Angeles', async ({ cms, browser, baseURL, browserName }) => {
  test.setTimeout(150_000)
  const tag = `hiy53-${browserName}-sc`

  // 1. Old 2004-06-18 (legacy 12:00Z, null precision) -> Year 2004 (2004-01-01T00:00:00.000Z).
  const cutId = await cms.publish('articles', { slug: `${tag}-cut`, title: `${tag} Cut`, publishedAt: '2004-06-18T12:00:00.000Z' }, `${tag} 截短`)
  await cms.update(`/api/articles/${cutId}?draft=true&locale=zh`, { publishedAt: '2004', publishedAtPrecision: 'year' })

  // 2. State 06: old 2004-01-01 (null precision) -> Year 2004 (only publishedAtPrecision changes; ISO stays 2004-01-01T00:00:00.000Z).
  const state06Id = await cms.publish('articles', { slug: `${tag}-s06`, title: `${tag} State06`, publishedAt: '2004-01-01T00:00:00.000Z' }, `${tag} 状态06`)
  await cms.update(`/api/articles/${state06Id}?draft=true&locale=zh`, { publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' })

  // 3. State 17: clearing 2016-06 (2016-06-01T00:00:00.000Z, month) -> null / null.
  const clearId = await cms.publish('publications', { slug: `${tag}-s17`, title: `${tag} State17`, publishedAt: '2016-06', publishedAtPrecision: 'month' }, `${tag} 状态17`)
  await cms.update(`/api/publications/${clearId}?draft=true&locale=zh`, { publishedAt: null, publishedAtPrecision: null })

  // 4. Same-display: 2004-06-18 (legacy 12:00Z, null precision) -> explicit day 2004-06-18 (00:00:00.000Z, day).
  const sameId = await cms.publish('articles', { slug: `${tag}-same`, title: `${tag} Same`, publishedAt: '2004-06-18T12:00:00.000Z' }, `${tag} 同显示`)
  await cms.update(`/api/articles/${sameId}?draft=true&locale=zh`, { publishedAt: '2004-06-18T00:00:00.000Z', publishedAtPrecision: 'day' })

  const openPublishDialog = async (page: Page, path: string, ui: 'en' | 'zh') => {
    await page.goto(`${path}?locale=zh`)
    await setUiLang(page, ui)
    await page.locator('#action-save').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    return dialog
  }

  for (const timezoneId of ['Asia/Shanghai', 'America/Los_Angeles'] as const) {
    const context = await browser.newContext({ baseURL: baseURL!, timezoneId, viewport: { width: 1440, height: 1000 } })
    const page = await context.newPage()
    try {
      await signInPageWithMfaSession(page, 'editor', baseURL!)

      // Case 1: 2004-06-18 -> 2004 (single row, no Date Precision row, no 12/31/2003 or 01/01/2004).
      const cutDialogEn = await openPublishDialog(page, `/admin/collections/articles/${cutId}`, 'en')
      await expect(cutDialogEn.getByRole('status').getByRole('listitem')).toHaveText(['Published At: 2004-06-18 → 2004'])
      await expect(cutDialogEn.getByRole('status')).not.toContainText(/Date Precision|12\/31\/2003|01\/01\/2004/)

      // Case 2: State 06 (only precision changed) -> 2004-01-01 -> 2004 (single row, no Date Precision row).
      const s06DialogZh = await openPublishDialog(page, `/admin/collections/articles/${state06Id}`, 'zh')
      await expect(s06DialogZh.getByRole('status').getByRole('listitem')).toHaveText(['发布日期：2004-01-01 → 2004'])
      await expect(s06DialogZh.getByRole('status')).not.toContainText(/日期精度|01\/01\/2004|12\/31\/2003/)

      // Case 3: State 17 clearing 2016-06 -> 未填写 (ZH) / Not set (EN) (no 05/31/2016 or 06/01/2016).
      const s17DialogZh = await openPublishDialog(page, `/admin/collections/publications/${clearId}`, 'zh')
      await expect(s17DialogZh.getByRole('status').getByRole('listitem')).toHaveText(['发布日期：2016-06 → 未填写'])
      await expect(s17DialogZh.getByRole('status')).not.toContainText(/日期精度|05\/31\/2016|06\/01\/2016/)

      const s17DialogEn = await openPublishDialog(page, `/admin/collections/publications/${clearId}`, 'en')
      await expect(s17DialogEn.getByRole('status').getByRole('listitem')).toHaveText(['Published At: 2016-06 → Not set'])
      await expect(s17DialogEn.getByRole('status')).not.toContainText(/Date Precision|05\/31\/2016|06\/01\/2016/)

      // Case 4: Same-display 2004-06-18 (null -> explicit day) -> row omitted & no empty <ul>.
      const sameDialogEn = await openPublishDialog(page, `/admin/collections/articles/${sameId}`, 'en')
      await expect(sameDialogEn.getByRole('status').locator('ul')).toHaveCount(0)
      await expect(sameDialogEn.getByRole('status').getByRole('listitem')).toHaveCount(0)
      await expect(sameDialogEn.getByRole('status')).toHaveText('')
    } finally {
      await context.close()
    }
  }
})

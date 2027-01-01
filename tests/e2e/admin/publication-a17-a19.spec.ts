import { expect, type Page } from '@playwright/test'
import { test, textBody } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

async function assertNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

const fieldTops = (page: Page, ids: string[]) => page.evaluate((names) => names.map((name) => {
  const element = document.querySelector(`#field-${name}`)
  return element ? element.getBoundingClientRect().top : null
}), ids)

test('A17 lists the publication columns in EN and ZH, links rows, and keeps 390px scroll inside the table container', async ({ cms, page, baseURL }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('hiy64-list.webp', 'HIY64 list cover')
  await cms.publish(
    'publications',
    { title: 'HIY64 List Book', publisher: 'HIY64 Press', authors: 'HIY64 Team', isbn: '978-7-64-000001-1', publishedAt: '2020-05', publishedAtPrecision: 'month', cover: image },
    'HIY64 列表图书',
    { publisher: 'HIY64 出版社', authors: 'HIY64 团队' },
  )
  await signInPageWithMfaSession(page, 'editor', baseURL)

  const checkHeaders = async (lng: 'en' | 'zh', expected: string[], forbidden: RegExp) => {
    await page.context().addCookies([{ name: 'payload-lng', value: lng, url: String(baseURL) }])
    await page.goto('/admin/collections/publications')
    const headers = page.locator('table thead th')
    await expect(headers.first()).toBeVisible()
    const texts = (await headers.allInnerTexts())
      .map((text) => text.trim().replace(/^_status$/, lng === 'zh' ? '状态' : 'Status'))
      .filter(Boolean)
      .filter((text) => !/ — (English|英文)$/.test(text))
      .map((text) => text.replace(/ — (Chinese|中文)$/, ''))
    expect(texts.slice(0, expected.length), lng).toEqual(expected)
    expect(texts.join('|'), lng).not.toMatch(forbidden)
    // HIY-53 precision formatting and the normalized ISBN stay on the cells.
    await expect(page.locator('table tbody tr', { hasText: 'HIY64 List Book' })).toContainText('2020-05')
    await expect(page.locator('table tbody tr', { hasText: 'HIY64 List Book' })).toContainText('9787640000011')
    // A17: clicking a row cell navigates to the record.
    await page.locator('table tbody td a[href*="/collections/publications/"]').first().click()
    await expect(page).toHaveURL(/\/admin\/collections\/publications\/\d+/)
  }

  await page.setViewportSize({ width: 1440, height: 1000 })
  await checkHeaders('en', ['Cover', 'Title', 'Publisher', 'Authors', 'Published At', 'ISBN', 'Status'], /Gallery|Unfold|Contents|Inside pages|Publication Information|Back Cover|Summary|Body Backup|Search Text/)
  await checkHeaders('zh', ['封面', '标题', '出版社', '作者', '发布日期', 'ISBN', '状态'], /图集|展开|目录|内页|出版信息|封底|摘要|正文备份|搜索文字/)

  // 390px: the document never scrolls sideways; the table scrolls inside its own container,
  // and the last column is fully reachable there.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/collections/publications')
  await expect(page.locator('table thead th').first()).toBeVisible()
  await assertNoHorizontalOverflow(page)
  const scroller = await page.evaluate(() => {
    let element = document.querySelector('table')?.parentElement ?? null
    while (element && element !== document.body) {
      const style = getComputedStyle(element)
      if (/(auto|scroll)/.test(style.overflowX) && element.scrollWidth > element.clientWidth) {
        element.scrollLeft = element.scrollWidth
        return { found: true, remaining: element.scrollWidth - element.clientWidth }
      }
      element = element.parentElement
    }
    return { found: false }
  })
  expect(scroller.found).toBe(true)
  const lastHeader = page.locator('table thead th').last()
  await expect(lastHeader).toBeVisible()
  await expect(lastHeader).toHaveText(/_?status|状态/)
  await assertNoHorizontalOverflow(page)
})

test('A18 places About the Publication below Back Cover with FixedToolbar, keeps it optional, retires summary/searchText/bodyBackup/gallery, and shows HIY-16 notes', async ({ cms, page, baseURL }) => {
  test.setTimeout(120_000)
  const cover = await cms.upload('hiy64-cover.webp', 'HIY64 cover')
  const back = await cms.upload('hiy64-back.webp', 'HIY64 back cover')
  const optionalId = await cms.publish('publications', { title: 'HIY64 Optional Body', cover, backCover: back }, 'HIY64 可选简介')
  expect(optionalId).toBeGreaterThan(0)
  const pubId = await cms.create('publications', { slug: 'hiy64-body-pub', title: 'HIY64 Body Pub', cover, backCover: back }, '?draft=true&locale=en')
  await cms.update(`/api/publications/${pubId}?draft=true&locale=zh`, { title: 'HIY64 正文图书' })

  await signInPageWithMfaSession(page, 'editor', baseURL)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.context().addCookies([{ name: 'payload-lng', value: 'en', url: String(baseURL) }])
  await page.goto(`/admin/collections/publications/${pubId}?locale=zh`)
  await page.waitForLoadState('networkidle')

  // Retired columns have no form input at all (NoField, never admin.hidden).
  for (const selector of ['#field-summary', '.language-pair--of-summary', '#field-searchText', '#field-bodyBackup', '#field-gallery']) {
    await expect(page.locator(selector)).toHaveCount(0)
  }
  // A19 admin order: the six fixed subheadings with contentsText/bibliography tucked under their sections.
  const ids = ['cover', 'unfoldImages', 'contentsImages', 'contentsText', 'insidePagesImages', 'publicationInfoImages', 'bibliography', 'backCover']
  const tops = await fieldTops(page, ids)
  expect(tops.every((top) => top !== null)).toBe(true)
  expect(tops).toEqual([...tops].sort((a, b) => Number(a) - Number(b)))

  // Body (About the Publication) sits below Back Cover and above SEO, with an always-visible FixedToolbar.
  const bodyPair = page.locator('.language-pair--of-body')
  await expect(bodyPair).toBeVisible()
  await expect(bodyPair).toContainText('About the Publication — Chinese')
  await expect(bodyPair).toContainText('About the Publication — English')
  const placement = await page.evaluate(() => {
    const backCover = document.querySelector('#field-backCover')
    const body = document.querySelector('.language-pair--of-body')
    const seo = document.querySelector('#field-seo')
    return Boolean(backCover && body && seo
      && (backCover.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING)
      && (body.compareDocumentPosition(seo) & Node.DOCUMENT_POSITION_FOLLOWING))
  })
  expect(placement).toBe(true)
  await expect(bodyPair.locator('.fixed-toolbar').first()).toBeVisible()
  // HIY-16 待办 1/2: the fixed-subheading fields explain the empty-hides rule.
  const unfoldField = page.locator('div.field-type', { has: page.getByText('Unfold', { exact: true }) }).first()
  await expect(unfoldField).toContainText('an empty section stays hidden')
  // Same wording on Back Cover and About the Publication (body).
  await expect(page.locator('div.field-type', { has: page.getByText('Back Cover', { exact: true }) }).first()).toContainText('an empty section stays hidden')
  await expect(bodyPair).toContainText('an empty section stays hidden')
  await assertNoHorizontalOverflow(page)

  // Mobile admin form (390px): zero horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 })
  await assertNoHorizontalOverflow(page)

  // Chinese HIY-16 / label check.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: String(baseURL) }])
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(bodyPair).toContainText('出版物简介 — 中文')
  await expect(bodyPair).toContainText('出版物简介 — 英文')
  await expect(page.locator('div.field-type', { has: page.getByText('展开状态', { exact: true }) }).first()).toContainText('留空则前台隐藏该区块')
  await expect(page.locator('div.field-type', { has: page.getByText('封底', { exact: true }) }).first()).toContainText('留空则前台隐藏该区块')
  await expect(bodyPair).toContainText('留空则前台隐藏该区块')
})

test('A19 renders the six fixed subheadings in order, hides empty sections, tucks contents text under Contents, ignores the retired gallery, and guards media usage', async ({ cms, page, request, baseURL }) => {
  test.setTimeout(150_000)
  const cover = await cms.upload('hiy64-a19-cover.webp', 'HIY64 A19 cover')
  const spread = await cms.upload('hiy64-a19-spread.webp', 'HIY64 A19 unfold')
  const contents = await cms.upload('hiy64-a19-contents.webp', 'HIY64 A19 contents')
  const pageImg = await cms.upload('hiy64-a19-page.webp', 'HIY64 A19 inside page')
  const info = await cms.upload('hiy64-a19-info.webp', 'HIY64 A19 publication info')
  const back = await cms.upload('hiy64-a19-back.webp', 'HIY64 A19 back cover')
  const legacy = await cms.upload('hiy64-a19-legacy.webp', 'HIY64 A19 legacy gallery')
  const sparse = await cms.upload('hiy64-a19-sparse.webp', 'HIY64 A19 sparse page')

  const pubId = await cms.create('publications', {
    slug: 'hiy64-a19-catalogue',
    title: 'HIY64 A19 Catalogue',
    cover,
    unfoldImages: [spread],
    contentsImages: [contents],
    contentsText: 'HIY64_A19_PLATE_LIST',
    insidePagesImages: [pageImg],
    publicationInfoImages: [info],
    bibliography: 'HIY64 A19 refs',
    backCover: back,
    body: textBody('HIY64_A19_BODY_TOKEN'),
  }, '?draft=true&locale=en')
  await cms.update(`/api/publications/${pubId}?draft=true&locale=zh`, { title: 'HIY64 A19 图录', contentsText: 'HIY64_A19_中文目录', body: textBody('HIY64_A19_中文正文') })
  await cms.update(`/api/publications/${pubId}?locale=en&publishAllLocales=true`, { _status: 'published' })

  // A publication that only has the retired flat gallery populated: the detail page reads none of it.
  await cms.publish('publications', { slug: 'hiy64-a19-legacy', title: 'HIY64 A19 Legacy', cover, gallery: [legacy] }, 'HIY64 A19 旧图集')
  // A sparse publication: only inside pages — every other fixed subheading stays hidden.
  await cms.publish('publications', { slug: 'hiy64-a19-sparse', title: 'HIY64 A19 Sparse', cover, insidePagesImages: [sparse] }, 'HIY64 A19 稀疏图录')

  // With a single-language runner the public site serves English only; zh frontend checks need the bilingual env.
  const zhPublic = (process.env.PUBLIC_LOCALES ?? '').split(',').map((value) => value.trim()).includes('zh')
  for (const [locale, headings, absent, plateList, bodyToken] of ([
    ['en', ['Unfold', 'Contents', 'Inside pages', 'Publication Information', 'Back Cover'], ['展开', '目录', '内页', '封底'], 'HIY64_A19_PLATE_LIST', 'HIY64_A19_BODY_TOKEN'],
    ...(zhPublic ? [['zh', ['展开状态', '目录', '内页', '出版信息', '封底'], ['Unfold', 'Contents', 'Inside pages'], 'HIY64_A19_中文目录', 'HIY64_A19_中文正文'] as const] : []),
  ] as const)) {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/${locale}/publications/hiy64-a19-catalogue`, { waitUntil: 'networkidle' })
    const h2Texts = await page.locator('article h2').allInnerTexts()
    expect(headings.filter((heading) => h2Texts.includes(heading)), locale).toEqual(headings)
    // The six subheadings appear in the fixed board order.
    const indexes = headings.map((heading) => h2Texts.indexOf(heading))
    expect(indexes.every((index) => index >= 0), locale).toBe(true)
    expect(indexes, locale).toEqual([...indexes].sort((a, b) => a - b))
    for (const heading of absent) expect(h2Texts, locale).not.toContain(heading)
    // Contents text sits inside the Contents section, right below its images.
    const contentsSection = page.locator('section', { has: page.getByRole('heading', { name: headings[1], exact: true }) })
    await expect(contentsSection).toContainText(plateList)
    // Body renders.
    await expect(page.locator('article')).toContainText(bodyToken)
    await assertNoHorizontalOverflow(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await assertNoHorizontalOverflow(page)

    // The retired gallery-only publication shows its cover but none of the old gallery sections.
    await page.goto(`/${locale}/publications/hiy64-a19-legacy`, { waitUntil: 'networkidle' })
    const legacyH2 = await page.locator('article h2').allInnerTexts()
    expect(legacyH2.filter((text) => ['Unfold', 'Contents', 'Inside pages', 'Publication Information', 'Back Cover', '展开状态', '目录', '内页', '出版信息', '封底'].includes(text))).toEqual([])
    // Sparse publication: only the populated subheading renders.
    await page.goto(`/${locale}/publications/hiy64-a19-sparse`, { waitUntil: 'networkidle' })
    const sparseH2 = await page.locator('article h2').allInnerTexts()
    expect(sparseH2.filter((text) => ['Unfold', 'Contents', 'Inside pages', 'Publication Information', 'Back Cover', '展开状态', '目录', '内页', '出版信息', '封底'].includes(text)))
      .toEqual([locale === 'zh' ? '内页' : 'Inside pages'])
  }

  // Search matches the published body text and NEVER a newer draft edit.
  await cms.update(`/api/publications/${pubId}?draft=true&locale=en`, { body: textBody('HIY64_A19_SECRET_DRAFT') })
  const hit = await (await request.get('/api/search?locale=en&q=HIY64_A19_BODY_TOKEN')).json()
  expect(hit.docs).toMatchObject([{ type: 'publication', title: 'HIY64 A19 Catalogue' }])
  const secret = await (await request.get('/api/search?locale=en&q=HIY64_A19_SECRET_DRAFT')).json()
  expect(secret.totalDocs).toBe(0)

  // usedIn lists Publications for the section images; beforeDelete refuses with 409 until removed.
  await signInPageWithMfaSession(page, 'admin', baseURL)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/admin/collections/media')
  const headers = page.locator('table thead th')
  await expect(headers.first()).toBeVisible()
  await expect(page.locator('table tbody tr', { hasText: 'hiy64-a19-page' })).toContainText('Publications')
  const blocked = await page.request.delete(`/api/media/${pageImg}`, { headers: { Origin: String(baseURL) } })
  expect(blocked.status()).toBe(409)
  expect(await blocked.text()).toContain('insidePagesImages')
  await cms.update(`/api/publications/${pubId}?locale=en&publishAllLocales=true`, { insidePagesImages: [], _status: 'published' })
  const allowed = await page.request.delete(`/api/media/${pageImg}`, { headers: { Origin: String(baseURL) } })
  expect(allowed.status()).toBe(200)
})

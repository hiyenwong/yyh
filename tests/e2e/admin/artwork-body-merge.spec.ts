import { expect, type Page } from '@playwright/test'
import { test, textBody } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

async function assertNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

test('A06 lists all 8 artwork columns cleanly in EN and ZH without retired columns', async ({ cms, page, baseURL }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('hiy61-list.webp', 'HIY61 list plate')
  await cms.publish(
    'artworks',
    { title: 'HIY61 List Work', dateValue: '1989', datePrecision: 'year', height: 90, width: 90, images: [image] },
    'HIY61 列表作品',
  )
  await signInPageWithMfaSession(page, 'editor', baseURL)
  await page.setViewportSize({ width: 1440, height: 1000 })

  const checkHeaders = async (lng: 'en' | 'zh', expected: string[], forbidden: RegExp) => {
    await page.context().addCookies([{ name: 'payload-lng', value: lng, url: String(baseURL) }])
    await page.goto('/admin/collections/artworks')
    const headers = page.locator('table thead th')
    await expect(headers.first()).toBeVisible()
    const texts = (await headers.allInnerTexts())
      .map((text) => text.trim().replace(/^_status$/, lng === 'zh' ? '状态' : 'Status'))
      .filter(Boolean)
      .filter((text) => !/ — (English|英文)$/.test(text))
      .map((text) => text.replace(/ — (Chinese|中文)$/, ''))
    expect(texts.slice(0, expected.length), lng).toEqual(expected)
    expect(texts.join('|'), lng).not.toMatch(forbidden)
  }

  await checkHeaders('en', ['Images', 'Title', 'Year', 'Genre', 'Medium', 'Dimensions', 'Size Bucket', 'Status'], /Display Order|Summary|Body Backup|Search Text/)
  await checkHeaders('zh', ['作品图片', '标题', '年份', '题材', '媒介', '尺寸', '尺寸档位', '状态'], /展示顺序|摘要|正文备份|搜索文字/)
})

test('A08 places Work Introduction below Images with FixedToolbar, keeps A10 support & HIY-16 notes, renders rich text on detail page, isolates drafts, and preserves HIY-118 & DC-006', async ({ cms, page, request, baseURL }) => {
  test.setTimeout(120_000)
  const plate = await cms.upload('hiy61-plate.webp', 'HIY61 plate')
  const embedded = await cms.upload('hiy61-inline.webp', 'HIY61 inline image')
  const poster = await cms.upload('hiy61-poster.webp', 'HIY61 poster')
  const exId = await cms.publish('exhibitions', { title: 'HIY61 Exhibition', poster, startDate: '2025-05-01', venue: 'Shenzhen Art Museum', city: 'Shenzhen', country: 'China' }, 'HIY61 展览', { venue: '深圳美术馆', city: '深圳', country: '中国' })
  const pubId = await cms.publish('publications', { title: 'HIY61 Monograph', publishedAt: '2025-06-01', publisher: 'Archive Press', publicationPlace: 'Shanghai' }, 'HIY61 图录', { publisher: '档案出版社', publicationPlace: '上海' })

  const richBody = (text: string, mediaId: number) => ({
    root: {
      type: 'root', version: 1, direction: null, format: '', indent: 0,
      children: [
        { type: 'paragraph', version: 1, direction: null, format: '', indent: 0, children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }] },
        { type: 'upload', version: 3, format: '', id: `inline-${mediaId}`, relationTo: 'media', value: mediaId, fields: null },
      ],
    },
  })

  // Optional body check: publishing without body succeeds.
  const optionalId = await cms.publish('artworks', { title: 'HIY61 Optional Body', images: [plate] }, 'HIY61 可选简介')
  expect(optionalId).toBeGreaterThan(0)

  const workId = await cms.create('artworks', {
    slug: 'hiy61-detail-work',
    title: 'HIY61 Detail Work',
    dateValue: '1989-01',
    datePrecision: 'month',
    height: 90,
    width: 90,
    images: [plate],
    body: richBody('HIY61_EN_BODY_TOKEN second line', embedded),
    relatedExhibitions: [exId],
    relatedPublications: [pubId],
  }, '?draft=true&locale=en')
  await cms.update(`/api/artworks/${workId}?draft=true&locale=zh`, {
    title: 'HIY61 详情作品',
    body: richBody('HIY61_ZH_BODY_TOKEN 第二行', embedded),
  })
  await cms.update(`/api/artworks/${workId}?locale=en&publishAllLocales=true`, { _status: 'published' })

  await signInPageWithMfaSession(page, 'editor', baseURL)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.context().addCookies([{ name: 'payload-lng', value: 'en', url: String(baseURL) }])
  await page.goto(`/admin/collections/artworks/${workId}?locale=zh`)
  await page.waitForLoadState('networkidle')

  // Retired summary & system columns absent; A10 support intact; HIY-16 descriptions shown.
  await expect(page.locator('#field-summary')).toHaveCount(0)
  await expect(page.locator('.language-pair--of-summary')).toHaveCount(0)
  await expect(page.locator('#field-displayOrder')).toHaveCount(0)
  await expect(page.locator('#field-searchText')).toHaveCount(0)
  await expect(page.locator('#field-bodyBackup')).toHaveCount(0)
  await expect(page.locator('#field-support')).toBeVisible()
  await expect(page.locator('#field-catalogueNumber').locator('xpath=ancestor::*[contains(@class,"field-type")][1]')).toContainText('Not shown on website')
  await expect(page.locator('#field-seo')).toContainText('Not shown on website')

  // Work Introduction sits directly below Images, with always-visible FixedToolbar.
  const bodyPair = page.locator('.language-pair--of-body')
  await expect(bodyPair).toBeVisible()
  await expect(bodyPair).toContainText('Work Introduction — Chinese')
  await expect(bodyPair).toContainText('Work Introduction — English')
  const isAfterImages = await page.evaluate(() => {
    const images = document.querySelector('#field-images')
    const body = document.querySelector('.language-pair--of-body')
    return Boolean(images && body && (images.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING))
  })
  expect(isAfterImages).toBe(true)
  await expect(bodyPair.locator('.fixed-toolbar').first()).toBeVisible()
  await assertNoHorizontalOverflow(page)

  // Mobile admin form (390px): zero horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 })
  await assertNoHorizontalOverflow(page)

  // Chinese HIY-16 label check.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: String(baseURL) }])
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(page.locator('#field-catalogueNumber').locator('xpath=ancestor::*[contains(@class,"field-type")][1]')).toContainText('前台暂不显示')
  await expect(page.locator('#field-seo')).toContainText('前台暂不显示')
  await expect(bodyPair).toContainText('作品简介 — 中文')
  await expect(bodyPair).toContainText('作品简介 — 英文')

  // Search matches published body text and NEVER leaks a newer draft edit.
  await cms.update(`/api/artworks/${workId}?draft=true&locale=en`, { body: textBody('HIY61_SECRET_DRAFT_ONLY') })
  const enHit = await (await request.get('/api/search?locale=en&q=HIY61_EN_BODY_TOKEN')).json()
  expect(enHit.docs).toMatchObject([{ type: 'artwork', title: 'HIY61 Detail Work' }])
  const zhHit = await (await request.get('/api/search?locale=zh&q=HIY61_ZH_BODY_TOKEN')).json()
  expect(zhHit.docs).toMatchObject([{ type: 'artwork', title: 'HIY61 详情作品' }])
  const secretHit = await (await request.get('/api/search?locale=en&q=HIY61_SECRET_DRAFT_ONLY')).json()
  expect(secretHit.totalDocs).toBe(0)

  // Frontend artwork detail renders rich-text body, preserves HIY-118 caption order & blocks, DC-006 alignment, 0 overflow at 1440px & 390px.
  for (const [locale, token, exTitle, pubTitle] of [
    ['en', 'HIY61_EN_BODY_TOKEN', 'HIY61 Exhibition', 'HIY61 Monograph'],
    ['zh', 'HIY61_ZH_BODY_TOKEN', 'HIY61 展览', 'HIY61 图录'],
  ] as const) {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/${locale}/works/hiy61-detail-work`, { waitUntil: 'networkidle' })
      const captionKeys = await page.locator('[data-work-caption-block] [data-work-caption]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('data-work-caption')),
      )
      expect(captionKeys).toEqual(['title', 'dimensions', 'date', 'body'])
      const bodyBlock = page.locator('[data-work-caption="body"]')
      await expect(bodyBlock).toContainText(token)
      await expect(bodyBlock.locator('img')).toHaveCount(1)
      await expect(page.locator('[data-work-related="exhibitions"]')).toContainText(exTitle)
      await expect(page.locator('[data-work-related="publications"]')).toContainText(pubTitle)
      if (width === 1440) {
        const align = await page.evaluate(() => {
          const facts = document.querySelector('[class*=viewerFacts]')!.getBoundingClientRect()
          const image = document.querySelector('[class*=viewerImage]')!.getBoundingClientRect()
          return Math.abs(facts.y - image.y)
        })
        expect(align).toBeLessThanOrEqual(1.5)
      }
      await assertNoHorizontalOverflow(page)
    }
  }
})

test('A09 sorts same-date artworks A-Z in both default and date-asc modes ignoring displayOrder', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('hiy61-sort.webp', 'HIY61 sort plate')
  for (const [title, zh, order] of [['Zebra', '斑马', 0], ['Apple', '苹果', 9], ['Mango', '芒果', 5]] as const) {
    await cms.publish('artworks', { title: `A09 ${title}`, displayOrder: order, dateValue: '2066', datePrecision: 'year', images: [image] }, `A09 ${zh}`)
  }

  for (const sort of ['', '&sort=date-asc']) {
    await page.goto(`/en/works?from=2066&to=2066${sort}`)
    const links = page.locator('[data-archive-page="works"]').getByRole('link', { name: /A09 (Apple|Mango|Zebra)/ })
    await expect(links).toHaveCount(3)
    expect(await links.allInnerTexts().then((texts) => texts.map((text) => text.match(/A09 \w+/)?.[0]))).toEqual(['A09 Apple', 'A09 Mango', 'A09 Zebra'])
  }

  await page.goto('/zh/works?from=2066&to=2066&sort=date-asc')
  const zhLinks = page.locator('[data-archive-page="works"]').getByRole('link', { name: /A09 (苹果|芒果|斑马)/ })
  await expect(zhLinks).toHaveCount(3)
  expect(await zhLinks.allInnerTexts().then((texts) => texts.map((text) => text.match(/A09 \S+/)?.[0]))).toEqual(['A09 斑马', 'A09 芒果', 'A09 苹果'])
})

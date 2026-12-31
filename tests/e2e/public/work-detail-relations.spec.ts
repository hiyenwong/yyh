import { expect, test } from '@playwright/test'
import { GONGAN_RECORD, ICP_RECORD, SITE_COPYRIGHT_ENTITY } from '../../../src/lib/site-footer'
import { bilingual, pageLocales } from './mode'

const base = process.env.BASE_PATH ?? ''
const HAN = /\p{Script=Han}/u

for (const locale of pageLocales) {
  const zh = locale === 'zh'
  const sep = zh ? '，' : ', '

  test(`work detail enforces DC-008 caption order, MoDao 1920 desktop alignment, plural headings, plain-text links and unclipped growth (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto(`${base}/${locale}/works/landscape-study`, { waitUntil: 'networkidle' })

    const viewer = page.locator('[data-archive-page="viewer"]')
    await expect(viewer).toBeVisible()

    // 1. Strict 4-line caption order: Title (700) -> Medium (400) -> Dimensions (400) -> Date (400), 18px/20px #101010 at 1920px.
    const captionBlock = viewer.locator('[data-work-caption-block]')
    const captionKeys = await captionBlock.locator('[data-work-caption]').evaluateAll((els) =>
      els.map((el) => ({
        key: el.getAttribute('data-work-caption'),
        text: el.textContent?.trim() ?? '',
        weight: Number(getComputedStyle(el).fontWeight),
        fontSize: Number.parseFloat(getComputedStyle(el).fontSize),
        lineHeight: Number.parseFloat(getComputedStyle(el).lineHeight),
        color: getComputedStyle(el).color,
        top: el.getBoundingClientRect().top,
      })),
    )
    expect(captionKeys.map((item) => item.key)).toEqual(['title', 'medium', 'dimensions', 'date'])
    expect(captionKeys[0].text).toBe(zh ? '风景习作' : 'Landscape study')
    expect(captionKeys[1].text).toBe(zh ? '布面丙烯' : 'acrylic on canvas')
    expect(captionKeys[2].text).toBe('90 × 90 cm')
    expect(captionKeys[3].text).toBe('1989-01')
    expect(captionKeys[0].weight).toBeGreaterThanOrEqual(700)
    for (const item of captionKeys.slice(1)) expect(item.weight).toBe(400)
    for (const item of captionKeys) {
      expect(item.fontSize).toBeCloseTo(18, 0)
      expect(item.lineHeight).toBeCloseTo(20, 0)
      expect(item.color).toBe('rgb(16, 16, 16)')
    }
    for (let i = 1; i < captionKeys.length; i++) {
      expect(captionKeys[i].top).toBeGreaterThan(captionKeys[i - 1].top)
    }

    // 2. Desktop 1920px geometry: left column top-aligned with artwork image frame ([700, 180, 960, 720] & left x=245, w=400, gap=55).
    const geometry = await page.evaluate(() => {
      const facts = document.querySelector('[class*=viewerFacts]')!.getBoundingClientRect()
      const image = document.querySelector('[class*=viewerImage]')!.getBoundingClientRect()
      const vp = document.querySelector('[class*=zoomViewport]')!.getBoundingClientRect()
      const exSection = document.querySelector('[data-work-related="exhibitions"]')!
      const pubSection = document.querySelector('[data-work-related="publications"]')!
      const exHeading = exSection.querySelector('h2')!
      const pubHeading = pubSection.querySelector('h2')!
      const exList = exSection.querySelector('ul')!
      const pubList = pubSection.querySelector('ul')!
      return {
        facts: { x: facts.x, y: facts.y, w: facts.width },
        image: { x: image.x, y: image.y, w: image.width, h: image.height },
        vp: { x: vp.x, y: vp.y, w: vp.width, h: vp.height },
        exHeadingY: exHeading.getBoundingClientRect().y,
        exHeadingStyle: {
          size: Number.parseFloat(getComputedStyle(exHeading).fontSize),
          lineHeight: Number.parseFloat(getComputedStyle(exHeading).lineHeight),
          weight: Number(getComputedStyle(exHeading).fontWeight),
          color: getComputedStyle(exHeading).color,
        },
        pubHeadingStyle: {
          size: Number.parseFloat(getComputedStyle(pubHeading).fontSize),
          lineHeight: Number.parseFloat(getComputedStyle(pubHeading).lineHeight),
          weight: Number(getComputedStyle(pubHeading).fontWeight),
          color: getComputedStyle(pubHeading).color,
        },
        exOverflow: {
          overflowY: getComputedStyle(exList).overflowY,
          clipped: exList.scrollHeight - exList.clientHeight,
          sectionOverflowY: getComputedStyle(exSection).overflowY,
          listHeight: exList.getBoundingClientRect().height,
        },
        pubOverflow: {
          overflowY: getComputedStyle(pubList).overflowY,
          clipped: pubList.scrollHeight - pubList.clientHeight,
          sectionOverflowY: getComputedStyle(pubSection).overflowY,
        },
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })
    expect(Math.abs(geometry.facts.y - geometry.image.y)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(geometry.facts.x - 245)).toBeLessThanOrEqual(2)
    expect(Math.abs(geometry.facts.w - 400)).toBeLessThanOrEqual(2)
    expect(Math.abs(geometry.image.x - 700)).toBeLessThanOrEqual(2)
    expect(Math.abs(geometry.image.y - 180)).toBeLessThanOrEqual(2)
    expect(Math.abs(geometry.image.w - 960)).toBeLessThanOrEqual(2)
    expect(Math.abs(geometry.vp.h - 720)).toBeLessThanOrEqual(2)
    expect(Math.abs(geometry.exHeadingY - 446)).toBeLessThanOrEqual(4)
    expect(geometry.overflowX).toBeLessThanOrEqual(0)

    // Headings typography: 16px/16px, 700, #000000.
    for (const style of [geometry.exHeadingStyle, geometry.pubHeadingStyle]) {
      expect(style.size).toBe(16)
      expect(style.lineHeight).toBe(16)
      expect(style.weight).toBeGreaterThanOrEqual(700)
      expect(style.color).toBe('rgb(0, 0, 0)')
    }

    // Long list grows naturally past 170px with zero clipping and no internal scrollbar.
    expect(geometry.exOverflow.listHeight).toBeGreaterThan(170)
    expect(geometry.exOverflow.overflowY).toBe('visible')
    expect(geometry.exOverflow.sectionOverflowY).toBe('visible')
    expect(geometry.exOverflow.clipped).toBeLessThanOrEqual(1)
    expect(geometry.pubOverflow.overflowY).toBe('visible')
    expect(geometry.pubOverflow.sectionOverflowY).toBe('visible')
    expect(geometry.pubOverflow.clipped).toBeLessThanOrEqual(1)

    // 3. Plural-symmetric English / localized Chinese headings, plain-text link formatting & sorting.
    const exSection = viewer.locator('[data-work-related="exhibitions"]')
    const pubSection = viewer.locator('[data-work-related="publications"]')
    await expect(exSection.getByRole('heading', { level: 2, name: zh ? '相关展览' : 'Related Exhibitions', exact: true })).toBeVisible()
    await expect(pubSection.getByRole('heading', { level: 2, name: zh ? '相关出版物' : 'Related Publications', exact: true })).toBeVisible()
    // Plain text links only (no embedded images/cards).
    await expect(exSection.locator('img')).toHaveCount(0)
    await expect(pubSection.locator('img')).toHaveCount(0)

    const exLinks = exSection.getByRole('link')
    await expect(exLinks).toHaveCount(4)
    expect(await exLinks.allInnerTexts()).toEqual(zh ? [
      `东方源流与演进——中国抽象艺术之旅${sep}深圳国际美术馆${sep}深圳${sep}中国${sep}2026`,
      `友涵与余友涵：余友涵的早期经验与晚期风格${sep}深圳美术馆${sep}深圳${sep}中国${sep}2025`,
      `循环·自由：余友涵八十年代抽象作品展${sep}上海当代艺术中心${sep}上海${sep}2024`,
      '长正文展览（测试样例）',
    ] : [
      `Oriental Origins & Evolution—A Journey of Chinese Abstract Art${sep}Shenzhen International Museum of Art${sep}Shenzhen${sep}China${sep}2026`,
      `Youhan and Yu Youhan: Yu Youhan’s Early Experience and Late Style${sep}Shenzhen Art Museum${sep}Shenzhen${sep}China${sep}2025`,
      `Cycle · Freedom: Yu Youhan’s Abstract Works in the 1980s${sep}Shanghai Contemporary Art Center${sep}Shanghai${sep}2024`,
      'Overflow exhibition (test fixture)',
    ])

    const pubLinks = pubSection.getByRole('link')
    await expect(pubLinks).toHaveCount(2)
    expect(await pubLinks.allInnerTexts()).toEqual(zh ? [
      `余友涵画集·补编一${sep}上海人民美术出版社${sep}上海${sep}2026`,
      `余友涵展览图录${sep}上海人民美术出版社${sep}上海${sep}2025`,
    ] : [
      `Yu Youhan Paintings, Supplement I${sep}Shanghai People's Fine Arts Publishing House${sep}Shanghai${sep}2026`,
      `Yu Youhan exhibition catalogue${sep}Shanghai People's Fine Arts Publishing House${sep}Shanghai${sep}2025`,
    ])

    // Link styles: 15px/21px, 400, #101010, no default underline, underline on hover & focus-visible.
    const firstEx = exLinks.first()
    await expect(firstEx).toHaveCSS('font-size', '15px')
    await expect(firstEx).toHaveCSS('line-height', '21px')
    await expect(firstEx).toHaveCSS('font-weight', '400')
    await expect(firstEx).toHaveCSS('color', 'rgb(16, 16, 16)')
    await expect(firstEx).toHaveCSS('text-decoration-line', 'none')
    await firstEx.hover()
    await expect(firstEx).toHaveCSS('text-decoration-line', 'underline')
    await page.mouse.move(0, 0)
    await firstEx.focus()
    await expect(firstEx).toHaveCSS('text-decoration-line', 'underline')
    await expect(firstEx).toHaveCSS('outline-style', 'solid')

    // 4. Close and navigation arrows maintain >=44x44px hit area and proper href with basePath.
    const closeLink = page.getByRole('link', { name: zh ? '关闭' : 'Close', exact: true })
    const nextLink = page.getByRole('link', { name: zh ? '下一件' : 'Next work', exact: true })
    const [closeBox, nextBox] = await Promise.all([closeLink.boundingBox(), nextLink.boundingBox()])
    expect(closeBox!.width).toBeGreaterThanOrEqual(44)
    expect(closeBox!.height).toBeGreaterThanOrEqual(44)
    expect(nextBox!.width).toBeGreaterThanOrEqual(44)
    expect(nextBox!.height).toBeGreaterThanOrEqual(44)
    await expect(closeLink).toHaveAttribute('href', `${base}/${locale}/works`)

    // 5. Clicking related exhibition and publication links navigates cleanly without double basePath or 404.
    await expect(firstEx).toHaveAttribute('href', `${base}/${locale}/exhibitions/oriental-origins-and-evolution`)
    await firstEx.click()
    await expect(page).toHaveURL(new RegExp(`${base.replace(/\//g, '\\/')}/${locale}/exhibitions/oriental-origins-and-evolution$`))
    await expect(page.getByRole('heading', { level: 1 })).toContainText(zh ? '东方源流与演进' : 'Oriental Origins & Evolution')

    await page.goto(`${base}/${locale}/works/landscape-study`, { waitUntil: 'networkidle' })
    const firstPub = page.locator('[data-work-related="publications"]').getByRole('link').first()
    await expect(firstPub).toHaveAttribute('href', `${base}/${locale}/publications/yu-youhan-paintings-supplement-i`)
    await firstPub.click()
    await expect(page).toHaveURL(new RegExp(`${base.replace(/\//g, '\\/')}/${locale}/publications/yu-youhan-paintings-supplement-i$`))
    await expect(page.getByRole('heading', { level: 1 })).toContainText(zh ? '余友涵画集·补编一' : 'Yu Youhan Paintings, Supplement I')
  })

  test(`hides empty related blocks cleanly and omits blank caption lines (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })

    // Both blocks empty: orchard has no related exhibitions or publications and no medium/dimensions/date.
    await page.goto(`${base}/${locale}/works/orchard`, { waitUntil: 'networkidle' })
    await expect(page.locator('[data-work-related="exhibitions"]')).toHaveCount(0)
    await expect(page.locator('[data-work-related="publications"]')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /Related Exhibitions|相关展览/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /Related Publications|相关出版物/ })).toHaveCount(0)
    await expect(page.locator('[data-work-caption]')).toHaveCount(1)
    await expect(page.locator('[data-work-caption="title"]')).toHaveText(zh ? '树木' : 'Trees')

    // Partial state: landscape has 1 related exhibition and 0 related publications.
    await page.goto(`${base}/${locale}/works/landscape`, { waitUntil: 'networkidle' })
    await expect(page.locator('[data-work-related="exhibitions"]')).toHaveCount(1)
    await expect(page.locator('[data-work-related="publications"]')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /Related Publications|相关出版物/ })).toHaveCount(0)
  })

  test(`responsive layout: 761-1049px two-column top-aligned and <=760px left-aligned vertical stack with >=44px links (${locale})`, async ({ page }) => {
    // Tablet / medium range: 1024px and 768px -> top-aligned two columns, left col ~34-38% of inner width, zero overlap/overflow.
    for (const width of [1024, 768]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${base}/${locale}/works/landscape-study`, { waitUntil: 'networkidle' })
      const metrics = await page.evaluate(() => {
        const viewer = document.querySelector('[data-archive-page="viewer"]')!
        const cs = getComputedStyle(viewer)
        const innerW = viewer.getBoundingClientRect().width
          - Number.parseFloat(cs.paddingLeft)
          - Number.parseFloat(cs.paddingRight)
          - Number.parseFloat(cs.columnGap)
        const facts = document.querySelector('[class*=viewerFacts]')!.getBoundingClientRect()
        const image = document.querySelector('[class*=viewerImage]')!.getBoundingClientRect()
        return {
          leftShare: facts.width / innerW,
          topDiff: Math.abs(facts.y - image.y),
          gap: image.left - facts.right,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })
      expect(metrics.leftShare, `${width}px left share`).toBeGreaterThanOrEqual(0.33)
      expect(metrics.leftShare, `${width}px left share`).toBeLessThanOrEqual(0.39)
      expect(metrics.topDiff, `${width}px top aligned`).toBeLessThanOrEqual(1.5)
      expect(metrics.gap, `${width}px no overlap`).toBeGreaterThanOrEqual(12)
      expect(metrics.overflowX, `${width}px zero overflow`).toBeLessThanOrEqual(0)
    }

    // Narrow / mobile range: 760px, 390px, 320px -> vertical stack: Image -> Caption -> Related Exhibitions -> Related Publications, left-aligned, >=44px link targets, zero overflow.
    for (const width of [760, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${base}/${locale}/works/landscape-study`, { waitUntil: 'networkidle' })
      const stack = await page.evaluate(() => {
        const image = document.querySelector('[class*=viewerImage]')!.getBoundingClientRect()
        const facts = document.querySelector('[class*=viewerFacts]')!
        const caption = document.querySelector('[data-work-caption-block]')!.getBoundingClientRect()
        const ex = document.querySelector('[data-work-related="exhibitions"]')!.getBoundingClientRect()
        const pub = document.querySelector('[data-work-related="publications"]')!.getBoundingClientRect()
        const links = [...document.querySelectorAll('[data-work-related] a')].map((a) => {
          const r = a.getBoundingClientRect()
          return { w: r.width, h: r.height }
        })
        return {
          image,
          caption,
          ex,
          pub,
          textAlign: getComputedStyle(facts).textAlign,
          links,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })
      expect(stack.textAlign, `${width}px left-aligned`).toBe('left')
      expect(stack.caption.top, `${width}px caption below image`).toBeGreaterThanOrEqual(stack.image.bottom - 1)
      expect(stack.ex.top, `${width}px exhibitions below caption`).toBeGreaterThanOrEqual(stack.caption.bottom - 1)
      expect(stack.pub.top, `${width}px publications below exhibitions`).toBeGreaterThanOrEqual(stack.ex.bottom - 1)
      expect(stack.overflowX, `${width}px zero overflow`).toBeLessThanOrEqual(0)
      for (const box of stack.links) {
        expect(box.w, `${width}px link touch width`).toBeGreaterThanOrEqual(44)
        expect(box.h, `${width}px link touch height`).toBeGreaterThanOrEqual(44)
      }
    }
  })
}

test('en-only mode leaks zero non-footer Han characters on populated and empty work detail pages', async ({ page }) => {
  test.skip(bilingual, 'single-language en-only check')
  for (const slug of ['landscape-study', 'orchard', 'landscape']) {
    await page.goto(`${base}/en/works/${slug}`, { waitUntil: 'networkidle' })
    const result = await page.evaluate(({ copyrightEntity, icpText, gonganText }) => {
      const footer = document.querySelector('footer[data-site-footer]')
      const allowed: Element[] = []
      if (footer) {
        const entity = footer.querySelector('[data-footer-item="copyright"] [lang="zh-Hans"]')
        if (entity?.textContent?.trim() === copyrightEntity) allowed.push(entity)
        const icp = footer.querySelector('[data-footer-item="icp"]')
        if (icp?.textContent?.trim() === icpText) allowed.push(icp)
        const gongan = footer.querySelector('[data-footer-item="gongan"]')
        if (gongan?.textContent?.trim() === gonganText) allowed.push(gongan)
      }
      const parts: string[] = [document.title]
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement
        if (!parent || parent.closest('script, style, noscript, template')) continue
        if (allowed.some((el) => parent === el || el.contains(parent))) continue
        parts.push(node.nodeValue ?? '')
      }
      return parts.join('\n')
    }, {
      copyrightEntity: SITE_COPYRIGHT_ENTITY,
      icpText: ICP_RECORD.text,
      gonganText: GONGAN_RECORD.text,
    })
    expect(HAN.test(result), slug).toBe(false)
  }
})

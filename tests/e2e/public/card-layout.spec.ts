import { expect, test, type Page } from '@playwright/test'

// Five picture shapes (width : height) and one long title verify artwork card geometry across ratios.
const SHAPES: ReadonlyArray<readonly [number, number]> = [[2, 3], [3, 2], [1, 1], [5, 1], [1, 5]]
const LONG_TITLE = 'A deliberately long English title that runs over several lines, Yu Youhan and his mountains, study twelve'
const DESKTOP_WIDTHS = [1920, 1440, 1024, 768]
const NARROW_WIDTHS = [390, 320]

interface Spec {
  name: string
  path: string
  cards: string
  detail?: boolean
  works?: boolean
}

const PAGES: Spec[] = [
  { name: 'home', path: '/en', cards: 'a[class*=workTile]:has([class*=workArt])' },
  { name: 'works', path: '/en/works', cards: 'a[class*=artCard]', works: true },
  { name: 'timeline', path: '/en/timeline?types=artwork', cards: 'a[class*=artCard]' },
  { name: 'exhibition detail', path: '/en/exhibitions/early-experience-and-last-style', cards: '[class*=detailSection] a[class*=artCard]', detail: true },
  { name: 'search', path: '/en/search?q=study', cards: 'a[class*=artCard]' },
]

async function applyShapes(page: Page, cards: string, { injectLongTitle = true }: { injectLongTitle?: boolean } = {}) {
  await page.locator(cards).first().waitFor()
  await page.evaluate(({ cards, shapes, title, injectLongTitle }) => {
    document.querySelectorAll(cards).forEach((card, index) => {
      const img = card.querySelector('img')
      if (!img) return
      const [w, h] = shapes[index % shapes.length]
      const expectedW = w * 100
      const expectedH = h * 100
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${expectedW}" height="${expectedH}"><rect width="100%" height="100%" fill="#345"/></svg>`
      img.removeAttribute('srcset')
      img.removeAttribute('sizes')
      img.loading = 'eager'
      img.setAttribute('width', String(expectedW))
      img.setAttribute('height', String(expectedH))
      img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`
      const strong = card.querySelector('strong')
      if (injectLongTitle && index === 1 && strong) strong.textContent = title
    })
  }, { cards, shapes: SHAPES, title: LONG_TITLE, injectLongTitle })
  await page.waitForFunction((selector) => [...document.querySelectorAll(`${selector} img`)]
    .every((el) => {
      const img = el as HTMLImageElement
      return img.src.startsWith('data:image/svg+xml,') && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
    }), cards)
}

interface Measured {
  card: { x: number; y: number; w: number; h: number }
  frame: { x: number; y: number; w: number; h: number }
  img: { left: number; top: number; right: number; bottom: number }
  content: { left: number; top: number; right: number; bottom: number }
  textTop: number
  strongTop: number
  gap: number
  textBottom: number
}

async function measure(page: Page, cards: string, topAligned: boolean): Promise<Measured[]> {
  return page.evaluate(({ selector, topAligned }) => [...document.querySelectorAll(selector)].map((card) => {
    const frame = card.querySelector('[class*=workArt], [class*=cardImage]')!
    const img = frame.querySelector('img')!
    const text = card.querySelector('[class*=caption], [class*=cardText]')!
    const strong = text.querySelector('strong') ?? text
    const c = card.getBoundingClientRect(), f = frame.getBoundingClientRect(), i = img.getBoundingClientRect()
    const t = text.getBoundingClientRect(), s = strong.getBoundingClientRect()
    const scale = Math.min(i.width / img.naturalWidth, i.height / img.naturalHeight)
    const cw = img.naturalWidth * scale, ch = img.naturalHeight * scale
    const cx = i.left + (i.width - cw) / 2
    const cy = topAligned ? i.top : i.top + (i.height - ch) / 2
    return {
      card: { x: c.x, y: c.y, w: c.width, h: c.height },
      frame: { x: f.x, y: f.y, w: f.width, h: f.height },
      img: { left: i.left, top: i.top, right: i.right, bottom: i.bottom },
      content: { left: cx, top: cy, right: cx + cw, bottom: cy + ch },
      textTop: t.top,
      strongTop: s.top,
      gap: Number.parseFloat(getComputedStyle(text).paddingTop),
      textBottom: t.bottom,
    }
  }), { selector: cards, topAligned })
}

// Director formal ruling for 1920px Works catalogue (HIY-90):
// 4 fixed columns x=148/602/1058/1513, slot width 260, row y=339/824/1309/1794/2279, constant row pitch 485;
// original aspect ratio, top-aligned and unclipped (260px max height is inferred); text fixed at y=632 below 0..235 masthead.
test('works list matches 1920px MoDao director grid, top-aligned unclipped images and fixed text baseline (HIY-90)', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  await applyShapes(page, 'a[class*=artCard]', { injectLongTitle: false })

  const mast = await page.locator('[class*=catalogueMasthead]').boundingBox()
  expect(mast).toBeTruthy()
  expect(mast!.y).toBe(0)
  expect(mast!.y + mast!.height).toBeLessThanOrEqual(236)

  const cards = await measure(page, 'a[class*=artCard]', true)
  expect(cards.length).toBeGreaterThanOrEqual(17)

  const expectedCols = [148, 602, 1058, 1513]
  const expectedRows = [339, 824, 1309, 1794, 2279]

  for (let idx = 0; idx < Math.min(cards.length, 20); idx++) {
    const col = idx % 4
    const row = Math.floor(idx / 4)
    const card = cards[idx]
    expect(Math.abs(card.frame.x - expectedCols[col]), `card ${idx} col x`).toBeLessThanOrEqual(2)
    expect(Math.abs(card.frame.w - 260), `card ${idx} width`).toBeLessThanOrEqual(1.5)
    expect(Math.abs(card.frame.h - 260), `card ${idx} height cap`).toBeLessThanOrEqual(1.5)
    expect(Math.abs(card.frame.y - expectedRows[row]), `card ${idx} row y`).toBeLessThanOrEqual(3)
    // Top-aligned, horizontally centered, unclipped inside the 260x260 slot.
    expect(Math.abs(card.content.top - card.frame.y), `card ${idx} top-aligned`).toBeLessThanOrEqual(1)
    expect(Math.abs((card.content.left + card.content.right) / 2 - (card.frame.x + card.frame.w / 2)), `card ${idx} centered x`).toBeLessThanOrEqual(1)
    expect(card.content.bottom, `card ${idx} max height 260`).toBeLessThanOrEqual(card.frame.y + 260.5)
    // Fixed text line y=632 in row 0 (+485 per row), independent of image bottom.
    const expectedTextY = 632 + row * 485
    expect(Math.abs(card.strongTop - expectedTextY), `card ${idx} text y`).toBeLessThanOrEqual(3)
    expect(card.strongTop - card.content.bottom, `card ${idx} text clear of image`).toBeGreaterThanOrEqual(30)
  }

  // Verify constant 485px row pitch across rows 1..5.
  for (let r = 1; r < 5; r++) {
    const prevRow = cards[(r - 1) * 4]
    const currRow = cards[r * 4]
    if (!currRow) break
    expect(Math.abs((currRow.frame.y - prevRow.frame.y) - 485), `row ${r} pitch`).toBeLessThanOrEqual(1.5)
    expect(Math.abs((currRow.strongTop - prevRow.strongTop) - 485), `row ${r} text pitch`).toBeLessThanOrEqual(1.5)
  }

  // Verify images of differing shapes on row 1 (portrait 2:3, landscape 3:2, square 1:1, ultra-wide 5:1) share identical text y.
  for (let col = 1; col < 4; col++) {
    expect(Math.abs(cards[col].strongTop - cards[0].strongTop)).toBeLessThanOrEqual(1)
  }
})

for (const spec of PAGES) {
  for (const width of DESKTOP_WIDTHS) {
    test(`${spec.name} desktop artwork cards keep MoDao frame and text alignment at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(spec.path, { waitUntil: 'networkidle' })
      await applyShapes(page, spec.cards)
      const cards = await measure(page, spec.cards, Boolean(spec.works))
      expect(cards.length).toBeGreaterThan(1)
      const frameShare = spec.detail ? 0.5814 : 0.597701
      const topShare = spec.detail ? 0.1395 : 0.197701
      const gapShare = spec.works ? 0.075862 : spec.detail ? 0.033 : 0.046
      for (const card of cards) {
        const { frame, img, content } = card
        expect(Math.abs(frame.w - frame.h)).toBeLessThanOrEqual(1)
        expect(Math.abs(frame.w - card.card.w * frameShare)).toBeLessThanOrEqual(1.5)
        expect(Math.abs(frame.y - card.card.y - card.card.w * topShare)).toBeLessThanOrEqual(1.5)
        expect(Math.abs(frame.x + frame.w / 2 - (card.card.x + card.card.w / 2))).toBeLessThanOrEqual(1)
        for (const box of [img, content]) {
          expect(box.left).toBeGreaterThanOrEqual(frame.x - 0.5)
          expect(box.top).toBeGreaterThanOrEqual(frame.y - 0.5)
          expect(box.right).toBeLessThanOrEqual(frame.x + frame.w + 0.5)
          expect(box.bottom).toBeLessThanOrEqual(frame.y + frame.h + 0.5)
        }
        expect(Math.abs((content.left + content.right) / 2 - (frame.x + frame.w / 2))).toBeLessThanOrEqual(1)
        if (spec.works) {
          expect(Math.abs(content.top - frame.y)).toBeLessThanOrEqual(1)
        } else {
          expect(Math.abs((content.top + content.bottom) / 2 - (frame.y + frame.h / 2))).toBeLessThanOrEqual(1)
        }
        expect(Math.abs(card.textTop - (frame.y + frame.h))).toBeLessThanOrEqual(1)
        expect(Math.abs(card.gap - card.card.w * gapShare)).toBeLessThanOrEqual(1)
        expect(card.textBottom).toBeLessThanOrEqual(card.card.y + card.card.h + 1)
      }
      const rows = new Map<number, Measured[]>()
      for (const card of cards) {
        const key = [...rows.keys()].find((y) => Math.abs(y - card.card.y) <= 1) ?? card.card.y
        rows.set(key, [...(rows.get(key) ?? []), card])
      }
      for (const row of rows.values()) {
        for (const card of row) {
          expect(Math.abs(card.frame.y - row[0].frame.y)).toBeLessThanOrEqual(1)
          expect(Math.abs(card.textTop - row[0].textTop)).toBeLessThanOrEqual(1)
          expect(Math.abs(card.card.h - row[0].card.h)).toBeLessThanOrEqual(1)
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }

  for (const width of NARROW_WIDTHS) {
    test(`${spec.name} narrow-screen cards keep PR #8 layout unclipped without overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(spec.path, { waitUntil: 'networkidle' })
      await applyShapes(page, spec.cards)
      const cards = await measure(page, spec.cards, false)
      expect(cards.length).toBeGreaterThan(1)
      for (const card of cards) {
        const { frame, img, content } = card
        for (const box of [img, content]) {
          expect(box.left).toBeGreaterThanOrEqual(frame.x - 1)
          expect(box.top).toBeGreaterThanOrEqual(frame.y - 1)
          expect(box.right).toBeLessThanOrEqual(frame.x + frame.w + 1)
          expect(box.bottom).toBeLessThanOrEqual(frame.y + frame.h + 1)
        }
        expect(card.textBottom).toBeLessThanOrEqual(card.card.y + card.card.h + 1)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }
}

test('timeline exhibition poster cards do not clip portrait posters on desktop or mobile', async ({ page }) => {
  for (const width of [1920, 768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/en/timeline?types=exhibition&brief=off', { waitUntil: 'networkidle' })
    const cardSelector = '[data-timeline-type=exhibition] a[class*=card]'
    await page.locator(cardSelector).first().waitFor()
    await applyShapes(page, cardSelector, { injectLongTitle: false })
    const cards = await measure(page, cardSelector, false)
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(card.img.bottom).toBeLessThanOrEqual(card.frame.y + card.frame.h + 1)
      expect(card.content.bottom).toBeLessThanOrEqual(card.frame.y + card.frame.h + 1)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
})

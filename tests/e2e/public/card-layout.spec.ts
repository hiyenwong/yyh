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
  objectFit: string
  objectPosition: string
  textTop: number
  strongTop: number
  gap: number
  textBottom: number
}

async function measure(page: Page, cards: string): Promise<Measured[]> {
  return page.evaluate((selector) => {
    const parsePos = (token: string | undefined, free: number) => {
      if (!token || token === 'center') return free / 2
      if (token === 'left' || token === 'top') return 0
      if (token === 'right' || token === 'bottom') return free
      if (token.endsWith('%')) return (Number.parseFloat(token) / 100) * free
      return Number.parseFloat(token) || 0
    }
    return [...document.querySelectorAll(selector)].map((card) => {
      const frame = card.querySelector('[class*=workArt], [class*=cardImage]')!
      const img = frame.querySelector('img')!
      const text = card.querySelector('[class*=caption], [class*=cardText]')!
      const strong = text.querySelector('strong') ?? text
      const c = card.getBoundingClientRect(), f = frame.getBoundingClientRect(), i = img.getBoundingClientRect()
      const t = text.getBoundingClientRect(), s = strong.getBoundingClientRect()
      const cs = getComputedStyle(img)
      const scale = Math.min(i.width / img.naturalWidth, i.height / img.naturalHeight)
      const cw = img.naturalWidth * scale, ch = img.naturalHeight * scale
      const [posX, posY] = cs.objectPosition.trim().split(/\s+/)
      const cx = i.left + parsePos(posX, i.width - cw)
      const cy = i.top + parsePos(posY ?? posX, i.height - ch)
      return {
        card: { x: c.x, y: c.y, w: c.width, h: c.height },
        frame: { x: f.x, y: f.y, w: f.width, h: f.height },
        img: { left: i.left, top: i.top, right: i.right, bottom: i.bottom },
        content: { left: cx, top: cy, right: cx + cw, bottom: cy + ch },
        objectFit: cs.objectFit,
        objectPosition: cs.objectPosition,
        textTop: t.top,
        strongTop: s.top,
        gap: Number.parseFloat(getComputedStyle(text).paddingTop),
        textBottom: t.bottom,
      }
    })
  }, cards)
}

// Director formal correction ruling DC-006 (HIY-115, replacing DC-004):
// 4 fixed columns x=148/602/1058/1513, slot width 260x260, row y=339/824/1309/1794/2279, constant row pitch 485;
// original aspect ratio, strictly horizontally + vertically centered and unclipped inside 260x260;
// text fixed at y=632 below 0..235 masthead.
test('works list matches 1920px MoDao director grid, H+V centered unclipped images and fixed text baseline (DC-006 / HIY-115)', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/en/works', { waitUntil: 'networkidle' })
  await applyShapes(page, 'a[class*=artCard]', { injectLongTitle: false })

  const mast = await page.locator('[class*=catalogueMasthead]').boundingBox()
  expect(mast).toBeTruthy()
  expect(mast!.y).toBe(0)
  expect(mast!.y + mast!.height).toBeLessThanOrEqual(236)

  const cards = await measure(page, 'a[class*=artCard]')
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
    // Strictly horizontally and vertically centered, unclipped inside the 260x260 slot.
    expect(card.objectFit, `card ${idx} object-fit`).toBe('contain')
    expect(Math.abs((card.content.left + card.content.right) / 2 - (card.frame.x + card.frame.w / 2)), `card ${idx} centered x`).toBeLessThanOrEqual(1)
    expect(Math.abs((card.content.top + card.content.bottom) / 2 - (card.frame.y + card.frame.h / 2)), `card ${idx} centered y`).toBeLessThanOrEqual(1)
    expect(card.content.left, `card ${idx} left inside frame`).toBeGreaterThanOrEqual(card.frame.x - 0.5)
    expect(card.content.top, `card ${idx} top inside frame`).toBeGreaterThanOrEqual(card.frame.y - 0.5)
    expect(card.content.right, `card ${idx} right inside frame`).toBeLessThanOrEqual(card.frame.x + card.frame.w + 0.5)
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
    test(`${spec.name} desktop artwork cards keep MoDao frame and H+V center alignment at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(spec.path, { waitUntil: 'networkidle' })
      await applyShapes(page, spec.cards)
      const cards = await measure(page, spec.cards)
      expect(cards.length).toBeGreaterThan(1)
      const frameShare = spec.detail ? 0.5814 : 0.597701
      const topShare = spec.detail ? 0.1395 : 0.197701
      const gapShare = spec.works ? 0.075862 : spec.detail ? 0.033 : 0.046
      for (const card of cards) {
        const { frame, img, content } = card
        expect(card.objectFit).toBe('contain')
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
        expect(Math.abs((content.top + content.bottom) / 2 - (frame.y + frame.h / 2))).toBeLessThanOrEqual(1)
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
    test(`${spec.name} narrow-screen cards keep H+V center alignment unclipped without overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(spec.path, { waitUntil: 'networkidle' })
      await applyShapes(page, spec.cards)
      const cards = await measure(page, spec.cards)
      expect(cards.length).toBeGreaterThan(1)
      for (const card of cards) {
        const { frame, img, content } = card
        expect(card.objectFit).toBe('contain')
        expect(Math.abs(frame.w - frame.h)).toBeLessThanOrEqual(1)
        expect(Math.abs(frame.x + frame.w / 2 - (card.card.x + card.card.w / 2))).toBeLessThanOrEqual(1)
        for (const box of [img, content]) {
          expect(box.left).toBeGreaterThanOrEqual(frame.x - 1)
          expect(box.top).toBeGreaterThanOrEqual(frame.y - 1)
          expect(box.right).toBeLessThanOrEqual(frame.x + frame.w + 1)
          expect(box.bottom).toBeLessThanOrEqual(frame.y + frame.h + 1)
        }
        expect(Math.abs((content.left + content.right) / 2 - (frame.x + frame.w / 2))).toBeLessThanOrEqual(1)
        expect(Math.abs((content.top + content.bottom) / 2 - (frame.y + frame.h / 2))).toBeLessThanOrEqual(1)
        expect(card.textBottom).toBeLessThanOrEqual(card.card.y + card.card.h + 1)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }
}

test('artwork detail viewer keeps images H+V centered at idle and zoomed across desktop and narrow viewports', async ({ page }) => {
  const viewerShapes: ReadonlyArray<readonly [number, number]> = [[1, 1], [5, 1], [1, 5]]
  for (const width of [1920, 1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/en/works/landscape-study', { waitUntil: 'networkidle' })
    for (const [sw, sh] of viewerShapes) {
      const naturalW = sw * 240
      const naturalH = sh * 240
      await page.evaluate(({ w, h }) => {
        const img = document.querySelector('[class*=zoomViewport] img') as HTMLImageElement | null
        if (!img) return
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#345"/></svg>`
        img.removeAttribute('srcset')
        img.removeAttribute('sizes')
        img.setAttribute('width', String(w))
        img.setAttribute('height', String(h))
        img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`
      }, { w: naturalW, h: naturalH })
      await page.waitForFunction(() => {
        const img = document.querySelector('[class*=zoomViewport] img') as HTMLImageElement | null
        return Boolean(img && img.src.startsWith('data:image/svg+xml,') && img.complete && img.naturalWidth > 0)
      })

      const readViewer = () => page.evaluate(() => {
        const vp = document.querySelector('[class*=zoomViewport]')!
        const img = vp.querySelector('img')!
        const v = vp.getBoundingClientRect()
        const i = img.getBoundingClientRect()
        return {
          vp: { left: v.left, top: v.top, right: v.right, bottom: v.bottom, w: v.width, h: v.height, scrollLeft: vp.scrollLeft, scrollTop: vp.scrollTop, scrollW: vp.scrollWidth, scrollH: vp.scrollHeight, clientW: vp.clientWidth, clientH: vp.clientHeight },
          img: { left: i.left, top: i.top, right: i.right, bottom: i.bottom, w: i.width, h: i.height },
          dx: (i.left + i.width / 2) - (v.left + vp.clientWidth / 2),
          dy: (i.top + i.height / 2) - (v.top + vp.clientHeight / 2),
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })

      // Idle 100%: centered inside viewport without clipping or horizontal overflow.
      const idle = await readViewer()
      expect(Math.abs(idle.dx), `idle ${width}px ${sw}:${sh} dx`).toBeLessThanOrEqual(1.5)
      expect(Math.abs(idle.dy), `idle ${width}px ${sw}:${sh} dy`).toBeLessThanOrEqual(1.5)
      expect(idle.img.left, `idle ${width}px ${sw}:${sh} left`).toBeGreaterThanOrEqual(idle.vp.left - 1)
      expect(idle.img.top, `idle ${width}px ${sw}:${sh} top`).toBeGreaterThanOrEqual(idle.vp.top - 1)
      expect(idle.img.right, `idle ${width}px ${sw}:${sh} right`).toBeLessThanOrEqual(idle.vp.right + 1)
      expect(idle.img.bottom, `idle ${width}px ${sw}:${sh} bottom`).toBeLessThanOrEqual(idle.vp.bottom + 1)
      expect(idle.overflowX, `idle ${width}px ${sw}:${sh} overflow`).toBeLessThanOrEqual(0)

      // Zoom to 150%: remains centered and all 4 edges stay scroll-reachable without negative clipping.
      const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true })
      const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true })
      await zoomIn.click()
      await zoomIn.click()
      await expect(page.getByRole('status')).toHaveText('150%')
      const zoomed = await readViewer()
      expect(Math.abs(zoomed.img.w - idle.img.w * 1.5), `zoom150 ${width}px ${sw}:${sh} scaled width`).toBeLessThanOrEqual(2)
      expect(Math.abs(zoomed.img.h - idle.img.h * 1.5), `zoom150 ${width}px ${sw}:${sh} scaled height`).toBeLessThanOrEqual(2)
      expect(Math.abs(zoomed.dx), `zoom150 ${width}px ${sw}:${sh} dx`).toBeLessThanOrEqual(2)
      expect(Math.abs(zoomed.dy), `zoom150 ${width}px ${sw}:${sh} dy`).toBeLessThanOrEqual(2)
      expect(zoomed.overflowX, `zoom150 ${width}px ${sw}:${sh} overflow`).toBeLessThanOrEqual(0)

      // Verify top-left edge is reachable at scroll (0, 0) and bottom-right edge at max scroll.
      const edges = await page.evaluate(() => {
        const vp = document.querySelector('[class*=zoomViewport]')!
        const img = vp.querySelector('img')!
        vp.scrollLeft = 0
        vp.scrollTop = 0
        const v0 = vp.getBoundingClientRect()
        const i0 = img.getBoundingClientRect()
        vp.scrollLeft = vp.scrollWidth
        vp.scrollTop = vp.scrollHeight
        const v1 = vp.getBoundingClientRect()
        const i1 = img.getBoundingClientRect()
        return {
          topReachable: i0.top >= v0.top - 1.5,
          leftReachable: i0.left >= v0.left - 1.5,
          bottomReachable: i1.bottom <= v1.top + vp.clientHeight + 1.5,
          rightReachable: i1.right <= v1.left + vp.clientWidth + 1.5,
        }
      })
      expect(edges, `zoom150 ${width}px ${sw}:${sh} edges`).toEqual({
        topReachable: true,
        leftReachable: true,
        bottomReachable: true,
        rightReachable: true,
      })

      // Return to 100% idle centered.
      await zoomOut.click()
      await zoomOut.click()
      await expect(page.getByRole('status')).toHaveText('100%')
      const reset = await readViewer()
      expect(Math.abs(reset.dx), `reset ${width}px ${sw}:${sh} dx`).toBeLessThanOrEqual(1.5)
      expect(Math.abs(reset.dy), `reset ${width}px ${sw}:${sh} dy`).toBeLessThanOrEqual(1.5)
    }
  }
})

test('search work thumbnails keep 1:1 #E5E5E5 H+V center alignment and exhibition posters stay unclipped (DC-006 / DC-009)', async ({ page }) => {
  for (const width of [...DESKTOP_WIDTHS, ...NARROW_WIDTHS]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/en/search?q=study', { waitUntil: 'networkidle' })
    const workThumbs = '[data-search-thumb="work"]'
    await page.locator(workThumbs).first().waitFor()
    await page.evaluate(({ selector, shapes }) => {
      document.querySelectorAll(selector).forEach((frame, index) => {
        const img = frame.querySelector('img')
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
      })
    }, { selector: workThumbs, shapes: SHAPES })
    await page.waitForFunction((selector) => [...document.querySelectorAll(`${selector} img`)]
      .every((el) => {
        const img = el as HTMLImageElement
        return img.src.startsWith('data:image/svg+xml,') && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
      }), workThumbs)

    const measured = await page.evaluate((selector) => {
      const parsePos = (token: string | undefined, free: number) => {
        if (!token || token === 'center') return free / 2
        if (token === 'left' || token === 'top') return 0
        if (token === 'right' || token === 'bottom') return free
        if (token.endsWith('%')) return (Number.parseFloat(token) / 100) * free
        return Number.parseFloat(token) || 0
      }
      return [...document.querySelectorAll(selector)].map((frame) => {
        const img = frame.querySelector('img')!
        const f = frame.getBoundingClientRect()
        const i = img.getBoundingClientRect()
        const fcs = getComputedStyle(frame)
        const ics = getComputedStyle(img)
        const scale = Math.min(i.width / img.naturalWidth, i.height / img.naturalHeight)
        const cw = img.naturalWidth * scale
        const ch = img.naturalHeight * scale
        const [posX, posY] = ics.objectPosition.trim().split(/\s+/)
        const cx = i.left + parsePos(posX, i.width - cw)
        const cy = i.top + parsePos(posY ?? posX, i.height - ch)
        return {
          bg: fcs.backgroundColor,
          objectFit: ics.objectFit,
          frame: { x: f.x, y: f.y, w: f.width, h: f.height },
          content: { left: cx, top: cy, right: cx + cw, bottom: cy + ch },
        }
      })
    }, workThumbs)

    expect(measured.length).toBeGreaterThan(1)
    for (const item of measured) {
      expect(item.bg, `search ${width}px bg`).toBe('rgb(229, 229, 229)')
      expect(item.objectFit, `search ${width}px object-fit`).toBe('contain')
      expect(Math.abs(item.frame.w - item.frame.h), `search ${width}px 1:1`).toBeLessThanOrEqual(1)
      expect(Math.abs((item.content.left + item.content.right) / 2 - (item.frame.x + item.frame.w / 2)), `search ${width}px center x`).toBeLessThanOrEqual(1)
      expect(Math.abs((item.content.top + item.content.bottom) / 2 - (item.frame.y + item.frame.h / 2)), `search ${width}px center y`).toBeLessThanOrEqual(1)
      expect(item.content.left).toBeGreaterThanOrEqual(item.frame.x - 1)
      expect(item.content.top).toBeGreaterThanOrEqual(item.frame.y - 1)
      expect(item.content.right).toBeLessThanOrEqual(item.frame.x + item.frame.w + 1)
      expect(item.content.bottom).toBeLessThanOrEqual(item.frame.y + item.frame.h + 1)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }

  for (const width of [1920, 768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/en/search?q=early&in=exhibition', { waitUntil: 'networkidle' })
    const poster = page.locator('[data-search-thumb="exhibition"] img').first()
    await expect(poster).toBeVisible()
    await expect(poster).toHaveCSS('object-fit', 'contain')
    const bounds = await page.locator('[data-search-thumb="exhibition"]').first().evaluate((frame) => {
      const img = frame.querySelector('img')!
      const f = frame.getBoundingClientRect()
      const i = img.getBoundingClientRect()
      return { f, i }
    })
    expect(bounds.i.bottom).toBeLessThanOrEqual(bounds.f.bottom + 1)
    expect(bounds.i.right).toBeLessThanOrEqual(bounds.f.right + 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
})

test('timeline exhibition poster cards do not clip portrait posters on desktop or mobile', async ({ page }) => {
  for (const width of [1920, 768, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/en/timeline?types=exhibition&brief=off', { waitUntil: 'networkidle' })
    const cardSelector = '[data-timeline-type=exhibition] a[class*=card]'
    await page.locator(cardSelector).first().waitFor()
    await applyShapes(page, cardSelector, { injectLongTitle: false })
    const cards = await measure(page, cardSelector)
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(card.img.bottom).toBeLessThanOrEqual(card.frame.y + card.frame.h + 1)
      expect(card.content.bottom).toBeLessThanOrEqual(card.frame.y + card.frame.h + 1)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  }
})

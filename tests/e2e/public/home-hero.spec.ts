import { expect, test, type Page } from '@playwright/test'
import { pageLocales } from './mode'

// HIY-139 / DC-017: from 761px to 1200px the intro card is cut to the height left above the first quote.
const clampedWidths = [761, 768, 834, 1024, 1180, 1200]
const longIntro = {
  en: 'Graduated from Beijing Central Institute of Art and Design. From 1973 to 2003, he taught at Shanghai Institute of Art and Design. Before his death, he lived and worked in Shanghai. Yu Youhan is one of the first batch of contemporary Chinese artists to gain international recognition after the reform and opening up. Born in Shanghai in 1943, he explored Impressionist and Post-Impressionist approaches to landscape. From the 1980s onward, his paintings moved through circles, abstraction and political Pop. He participated in the 1993 Venice Biennale and the first Asia Pacific Triennial, and in the 1994 São Paulo Biennial.',
  zh: '毕业于北京中央工艺美术学院。1973 年至 2003 年，他在上海工艺美术学校任教，此后在上海生活和创作。余友涵是改革开放后最早获得国际关注的中国当代艺术家之一，也是中国二十世纪八九十年代前卫艺术运动中抽象艺术与政治波普的代表人物。余友涵于1943年出生于上海，他早年从印象派与后印象派的风景画入手，1980年代以来创作涵盖圆系列、抽象绘画和政治波普。他曾参加1993年威尼斯双年展、首届亚太当代艺术三年展和1994年圣保罗双年展。',
}

function heroLayout(page: Page) {
  return page.getByRole('region', { name: /Artist and featured work|艺术家与代表作品/ }).evaluate((hero) => {
    const boxes = [...hero.children].filter((child) => getComputedStyle(child).display !== 'none')
      .map((child) => ({ name: child.textContent!.slice(0, 20), box: child.getBoundingClientRect() }))
    const overlaps = boxes.flatMap((a, index) => boxes.slice(index + 1).filter((b) =>
      Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 1
      && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 1,
    ).map((b) => `${a.name} × ${b.name}`))
    const paragraph = hero.querySelector('p')!
    const more = paragraph.parentElement!.querySelector('a')!
    const card = paragraph.parentElement!.getBoundingClientRect()
    const cardStyle = getComputedStyle(paragraph.parentElement!)
    const style = getComputedStyle(paragraph)
    const lineHeight = parseFloat(style.lineHeight)
    const lines = Number(style.webkitLineClamp) || 0
    const moreBox = more.getBoundingClientRect()
    return {
      overlaps,
      moreInsideCard: moreBox.height > 0 && moreBox.top >= card.top && moreBox.bottom <= card.bottom,
      lines,
      // The clamped lines all show, and the card has no room left for one more.
      filled: lines > 0 && paragraph.scrollHeight > paragraph.clientHeight
        && lines * lineHeight <= paragraph.clientHeight + 1
        && parseFloat(cardStyle.maxHeight) - card.height < lineHeight + 1,
      untouched: cardStyle.maxHeight === 'none' && style.overflowY === 'visible' && lines === 0,
      text: paragraph.textContent,
    }
  })
}

for (const locale of pageLocales) {
  test(`keeps the ${locale} hero text boxes apart at every width`, async ({ page }) => {
    await page.goto(`/${locale}`)
    await page.evaluate(() => document.fonts.ready)
    for (const width of [320, ...clampedWidths, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(async () => (await heroLayout(page)).overlaps, { message: `${width}px` }).toEqual([])
      const layout = await heroLayout(page)
      expect(layout.moreInsideCard, `More at ${width}px`).toBe(true)
      if (clampedWidths.includes(width)) continue
      await expect.poll(async () => (await heroLayout(page)).untouched, { message: `no clamp at ${width}px` }).toBe(true)
    }
    // Both edges of the range. The overlap left at 1201px with this copy is outside DC-017.
    for (const width of [760, 1201]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(async () => (await heroLayout(page)).untouched, { message: `no clamp at ${width}px` }).toBe(true)
    }
  })

  test(`cuts a long ${locale} intro to the card height and keeps the full text`, async ({ page }) => {
    await page.setViewportSize({ width: 761, height: 900 })
    await page.goto(`/${locale}`)
    await page.evaluate(() => document.fonts.ready)
    // A line count means React has hydrated, so it will not restore its own text over the sample.
    await expect.poll(async () => (await heroLayout(page)).lines).toBeGreaterThan(0)
    await page.setViewportSize({ width: 1440, height: 900 })
    const paragraph = page.getByRole('region', { name: /Artist and featured work|艺术家与代表作品/ }).locator('p')
    await paragraph.evaluate((element, text) => { element.textContent = text }, longIntro[locale])
    const lines: number[] = []
    for (const width of clampedWidths) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(async () => (await heroLayout(page)).overlaps, { message: `${width}px` }).toEqual([])
      await expect.poll(async () => (await heroLayout(page)).filled, { message: `filled at ${width}px` }).toBe(true)
      const layout = await heroLayout(page)
      expect(layout.moreInsideCard, `More at ${width}px`).toBe(true)
      expect(layout.text).toBe(longIntro[locale])
      lines.push(layout.lines)
    }
    // The line count follows the card height, so a wider card shows more lines than the narrowest one.
    expect(lines.at(-1)).toBeGreaterThan(lines[0])
    // Back above the range nothing is left behind.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => (await heroLayout(page)).untouched).toBe(true)
  })
}

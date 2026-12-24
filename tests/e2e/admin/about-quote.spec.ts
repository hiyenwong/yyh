import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

const paragraph = (text: string) => ({ type: 'paragraph', version: 1, children: [{ type: 'text', version: 1, text, format: 0, detail: 0, mode: 'normal', style: '' }] })

test('keeps a quote with a picture inside its panel in both languages', async ({ cms, page }) => {
  const image = await cms.upload('quote-picture.webp', 'Quote picture')
  const body = (first: string, last: string) => ({ root: { type: 'root', version: 1, direction: 'ltr', format: '', indent: 0, children: [
    paragraph(first), { type: 'upload', version: 3, relationTo: 'media', value: image }, paragraph(last),
  ] } })
  for (const [locale, first, last] of [['en', 'Opening of the quote.', 'Closing of the quote.'], ['zh', '语录开头。', '语录结尾。']] as const) {
    const response = await cms.request.post(`/api/globals/aboutPage?locale=${locale}`, {
      headers: cms.headers, data: { quote: locale === 'en' ? 'A quote' : '一句语录', quoteBody: body(first, last) },
    })
    expect(response.ok(), await response.text()).toBeTruthy()
    for (const width of [768, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/${locale}/about`)
      const picture = page.locator('[class*=aboutQuote] img')
      await expect(picture).toBeVisible()
      const shape = await picture.evaluate((element) => {
        const img = element as HTMLImageElement
        const box = img.getBoundingClientRect()
        const panel = img.closest('[class*=aboutQuote]')!
        const style = getComputedStyle(panel)
        const inner = panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        const left = box.left - panel.getBoundingClientRect().left - parseFloat(style.paddingLeft)
        return { ratio: box.width / box.height, natural: img.naturalWidth / img.naturalHeight, height: box.height, width: box.width, naturalWidth: img.naturalWidth, inner, centred: Math.abs(left - (inner - box.width) / 2), padding: parseFloat(style.paddingBottom) }
      })
      expect(Math.abs(shape.ratio - shape.natural)).toBeLessThan(0.01)
      expect(shape.height).toBeLessThanOrEqual(width * (width >= 1024 ? 0.12 : 0.10) + 0.5)
      expect(shape.width).toBeLessThanOrEqual(Math.min(shape.inner, shape.naturalWidth) + 0.5)
      expect(shape.centred).toBeLessThan(1)
      expect(Math.abs(shape.padding - width * 0.02)).toBeLessThan(0.6)
    }
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(`/${locale}/about`)
    const panel = page.locator('[class*=aboutQuote]')
    const closing = panel.getByText(last)
    await closing.scrollIntoViewIfNeeded()
    await expect(panel.locator('img')).toBeVisible()
    const panelBox = await panel.boundingBox()
    const closingBox = await closing.boundingBox()
    expect(closingBox!.y + closingBox!.height).toBeLessThanOrEqual(panelBox!.y + panelBox!.height)
    expect(await panel.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(0)
  }
})

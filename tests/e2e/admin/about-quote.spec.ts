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

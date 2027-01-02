import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

// HIY-66 A26: the about page edits three tail fields (quotes / photographs / collection),
// and a quote referenced by aboutPage.quotes cannot be deleted (409).
test('about page edits the quotes, photographs and collection fields', async ({ cms, page }) => {
  const en = await cms.create('quotes', { text: 'About page quote', author: 'Yu Youhan', _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${en}?locale=zh`, { text: '简介页金句', author: '余友涵', _status: 'published' })
  const other = await cms.create('quotes', { text: 'Unlinked quote', _status: 'published' }, '?locale=en')

  const first = await cms.upload('about-first.webp', 'First photograph')
  const second = await cms.upload('about-second.webp', 'Second photograph')
  const study = await cms.upload('about-study.webp', 'Collection study')

  const saveAbout = async (data: Record<string, unknown>) => {
    const response = await cms.request.post('/api/globals/aboutPage?locale=en', { headers: cms.headers, data })
    expect(response.ok(), await response.text()).toBeTruthy()
  }

  await saveAbout({ quotes: [en], photos: [first, second], collectionPhotos: [study] })

  for (const locale of ['en', 'zh'] as const) {
    await page.goto(`/${locale}/about`)
    const photograph = page.locator('[data-section="photograph"]')
    const collection = page.locator('[data-section="collection"]')
    const quotes = page.locator('[data-section="quotes"]')
    await expect(photograph.locator('h2')).toHaveText(locale === 'zh' ? '摄影' : 'photograph')
    await expect(collection.locator('h2')).toHaveText(locale === 'zh' ? '收藏' : 'collection')
    await expect(quotes.locator('h2')).toHaveText(locale === 'zh' ? '语录' : 'quotes')
    await expect(photograph.locator('img')).toHaveCount(2)
    await expect(collection.locator('img')).toHaveCount(1)
    // The selected quotes render as plain text: no author name and no link.
    // (A legacy quoteBody picture may still sit in this panel per DC-003 until it is migrated by hand.)
    await expect(quotes.getByText(locale === 'zh' ? '简介页金句' : 'About page quote')).toBeVisible()
    await expect(quotes.getByText('Yu Youhan')).toHaveCount(0)
    await expect(quotes.getByText('余友涵')).toHaveCount(0)
    await expect(quotes.locator('a')).toHaveCount(0)
    // DC-006: 1:1 #E5E5E5 slot, image centred and contained (ratio preserved by object-fit).
    for (const image of await page.locator('[class*=aboutPhotoFrame] img').all()) {
      const shape = await image.evaluate((element) => {
        const img = element as HTMLImageElement
        const box = img.getBoundingClientRect()
        const frameBox = img.closest('[class*=aboutPhotoFrame]')!.getBoundingClientRect()
        const style = getComputedStyle(img)
        const frameStyle = getComputedStyle(img.closest('[class*=aboutPhotoFrame]')!)
        return {
          ratio: frameBox.width / frameBox.height,
          background: frameStyle.backgroundColor,
          fit: style.objectFit,
          position: style.objectPosition,
          inside: box.width <= frameBox.width + 0.5 && box.height <= frameBox.height + 0.5,
          centredX: Math.abs(box.left + box.width / 2 - (frameBox.left + frameBox.width / 2)),
          centredY: Math.abs(box.top + box.height / 2 - (frameBox.top + frameBox.height / 2)),
        }
      })
      expect(Math.abs(shape.ratio - 1)).toBeLessThan(0.01)
      expect(shape.background).toBe('rgb(229, 229, 229)')
      expect(shape.fit).toBe('contain')
      expect(shape.position === 'center center' || shape.position === '50% 50%').toBe(true)
      expect(shape.inside).toBe(true)
      expect(shape.centredX).toBeLessThan(1)
      expect(shape.centredY).toBeLessThan(1)
    }
  }

  // The home page shows the first published about quote with its author.
  await page.goto('/en')
  await expect(page.locator('[class*=heroQuote]')).toContainText('About page quote')
  await expect(page.locator('[class*=heroQuote]')).toContainText('Yu Youhan')
  await page.goto('/zh')
  await expect(page.locator('[class*=heroQuote]')).toContainText('简介页金句')
  await expect(page.locator('[class*=heroQuote]')).toContainText('余友涵')

  // 409: a quote referenced by about_page.quotes cannot be deleted; unlinked quotes can.
  const blocked = await cms.request.delete(`/api/quotes/${en}`, { headers: cms.headers })
  expect(blocked.status()).toBe(409)
  expect(await blocked.text()).toContain('aboutPage')
  const removed = await cms.request.delete(`/api/quotes/${other}`, { headers: cms.headers })
  expect(removed.ok(), await removed.text()).toBeTruthy()
})

// N=0 hides a section entirely and lifts the collection into the photograph's grid slot.
test('about page hides empty sections and lifts the collection', async ({ cms, page }) => {
  const study = await cms.upload('lift-study.webp', 'Lifted collection')
  const saveEmpty = await cms.request.post('/api/globals/aboutPage?locale=en', { headers: cms.headers, data: { quotes: [], photos: [], collectionPhotos: [study] } })
  expect(saveEmpty.ok(), await saveEmpty.text()).toBeTruthy()

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/en/about')
  await expect(page.locator('[data-section="photograph"]')).toHaveCount(0)
  const collection = (await page.locator('[data-section="collection"]').boundingBox())!
  const bio = (await page.locator('[class*=aboutBio]').boundingBox())!
  // The collection takes the photograph's right-column slot (2 / 2).
  expect(Math.abs(collection.x - bio.x)).toBeLessThan(2)
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/en/about')
  const stacked = await page.evaluate(() => {
    const sections = [...document.querySelectorAll('[data-section]')]
    return sections.map((section) => section.getBoundingClientRect().y)
  })
  expect(stacked).toEqual([...stacked].sort((a, b) => a - b))
})

import { expect, test } from '@playwright/test'
import { bilingual } from './mode'

test('renders the MoDao homepage composition and its published navigation targets', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/en')
  await expect(page.getByRole('banner').getByRole('link', { name: 'YU YOUHAN ARCHIVE' })).toBeVisible()
  const home = page.locator('[data-archive-page=home]')
  const hero = home.getByRole('region', { name: 'Artist and featured work' })
  const heroArt = hero.getByRole('link', { name: /Circle/ })
  await expect(heroArt).toHaveAttribute('href', '/en/works/circle')
  const artworkBox = await heroArt.boundingBox()
  expect(artworkBox?.width).toBeCloseTo(890, -1)
  expect(artworkBox?.height).toBeCloseTo(748, -1)
  expect(artworkBox?.y).toBeGreaterThan(175)
  await expect(hero.getByRole('link', { name: 'More', exact: true })).toHaveAttribute('href', '/en/about')

  const works = home.getByRole('region', { name: 'Works', exact: true })
  const figure = works.getByRole('link', { name: 'Figure painting', exact: true }).first()
  const abstract = works.getByRole('link', { name: 'Abstract painting', exact: true })
  const landscape = works.getByRole('link', { name: 'Landscape painting', exact: true })
  const [figureBox, abstractBox, landscapeBox] = await Promise.all([figure.boundingBox(), abstract.boundingBox(), landscape.boundingBox()])
  expect(figureBox?.x).toBeCloseTo(60, -1)
  expect(abstractBox?.x).toBeCloseTo(970, -1)
  expect(landscapeBox?.x).toBeCloseTo(1425, -1)
  expect(landscapeBox?.y).toBeGreaterThan(abstractBox?.y ?? 0)
  await expect(works.getByRole('link', { name: /Ink figure study/ })).toHaveAttribute('href', '/en/works/ink-figure-study')
  // The portrait is the 5th figure work: in the fixtures, the first of the pagination works.
  await expect(works.getByRole('link', { name: /ZZ pagination test work 1/ })).toHaveAttribute('href', '/en/works/test-pagination-1')

  const exhibitions = home.getByRole('region', { name: 'Exhibitions', exact: true })
  const cards = exhibitions.getByRole('link', { name: /Youhan and Yu Youhan/ })
  await expect(cards).toHaveCount(9)
  await expect(cards.first()).toHaveAttribute('href', '/en/exhibitions/early-experience-and-last-style')
  await expect(cards.first().getByRole('img')).toHaveAttribute('src', /\/api\/prototype-image\/gallery/)
  const literature = home.getByRole('region', { name: 'Literature', exact: true })
  await expect(literature.getByRole('link', { name: /Edward Lucie-Smith/ }).first()).toHaveAttribute('href', '/en/articles/edward-lucie-smith-excerpt')
  await expect(literature.getByRole('link', { name: /Maximilian Leopold Langefeld/ }).first()).toBeVisible()
  const studioLogo = home.getByRole('region', { name: 'Studio', exact: true }).getByRole('img', { name: 'Yu Youhan Studio' })
  await studioLogo.scrollIntoViewIfNeeded()
  await expect.poll(() => studioLogo.evaluate((image) => image instanceof HTMLImageElement && image.naturalWidth)).toBeGreaterThan(0)

  if (bilingual) {
    await page.getByRole('link', { name: '中', exact: true }).click()
    await expect(page).toHaveURL(/\/zh$/)
    await page.setViewportSize({ width: 390, height: 900 })
    await expect(page.getByRole('heading', { name: /余友涵/ })).toBeVisible()
    await expect(home.getByRole('link', { name: '风景 绘画', exact: true })).toHaveAttribute('href', '/zh/works?genre=landscape')
  } else {
    await page.setViewportSize({ width: 390, height: 900 })
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

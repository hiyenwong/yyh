import { expect, test } from '@playwright/test'

test('uses the exhibition facet and opens gallery images by keyboard', async ({ page }) => {
  await page.goto('/en')
  await page.getByRole('navigation').getByRole('link', { name: 'Exhibition' }).click()
  await expect(page).toHaveURL(/timeline\?types=exhibition/)
  await page.getByRole('link', { name: /Youhan and Yu Youhan/ }).click()
  await expect(page.getByRole('heading', { name: /Youhan and Yu Youhan/ })).toBeVisible()
  await page.getByRole('button', { name: 'Enlarge image' }).press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('dialog').getByRole('img', { name: 'Installation view' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('searches across archive sections and displays the Chinese biography', async ({ page }) => {
  await page.goto('/en/search')
  await page.getByRole('searchbox', { name: 'Search the archive' }).fill('catalogue')
  await page.getByRole('search').getByRole('button', { name: 'Search' }).click()
  await expect(page.getByRole('heading', { name: 'Publications' })).toBeVisible()
  await page.getByRole('link', { name: /exhibition catalogue/ }).click()
  await expect(page.getByRole('heading', { name: 'Yu Youhan exhibition catalogue' })).toBeVisible()
  await page.goto('/zh/about')
  await expect(page.getByRole('heading', { name: '余友涵' })).toBeVisible()
  await expect(page.getByText(/1973年毕业/)).toBeVisible()
})

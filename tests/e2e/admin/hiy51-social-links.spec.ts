import { expect, test } from '@playwright/test'
import { signInPageWithMfaSession } from './mfa-helpers'

// HIY-51 (D5) social links, real-form regressions for the director's review:
// P1) saving with only the English label edited must keep the row's url (the form row carries no
//     _sbase_url, so the paired write itself must bring the shared url along);
// P2) after duplicating a link, editing only the English label must not raise a 409 row conflict,
//     and the Chinese/English labels and the url must stay on the same row.

type SavedRow = { id: string; label: { zh?: string | null; en?: string | null }; url?: string | null }

const signIn = async (page: import('@playwright/test').Page, baseURL: string) => {
  await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: baseURL }])
  await signInPageWithMfaSession(page, 'admin', baseURL)
}

const openSettings = async (page: import('@playwright/test').Page) => {
  await page.goto('/admin/globals/siteSettings')
  await expect(page.locator('.array-field')).toBeVisible()
  await expect(page.getByRole('button', { name: '保存并公开', exact: true })).toBeVisible()
}

const field = (page: import('@playwright/test').Page, row: number, name: string) => page.locator(`[id="field-socialLinks__${row}__${name}"]`)
const apiRows = async (page: import('@playwright/test').Page) => {
  const response = await page.request.get('/api/globals/siteSettings?locale=all&fallback-locale=false&depth=0')
  return ((await response.json()) as { socialLinks: SavedRow[] }).socialLinks ?? []
}
const resetRows = async (page: import('@playwright/test').Page, baseURL: string) => {
  const response = await page.request.post('/api/globals/siteSettings?locale=zh&depth=0', {
    data: { socialLinks: [] },
    headers: { origin: baseURL, referer: `${baseURL}/admin/globals/siteSettings` },
  })
  if (!response.ok()) throw new Error(`reset failed: ${response.status()}`)
  if ((await apiRows(page)).length) throw new Error('reset left rows behind')
}
const saveAndPublish = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: '保存并公开', exact: true }).click()
  await page.waitForTimeout(1200)
  await expect(page.locator('.toast-error')).toHaveCount(0)
}

test.describe('HIY-51 social links, director review regressions', () => {
  test('P1) editing only the English label keeps the url', async ({ page, baseURL }) => {
    page.setDefaultTimeout(15_000)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await signIn(page, baseURL!)
    await openSettings(page)
    await resetRows(page, baseURL!)
    await page.reload()

    await page.getByRole('button', { name: '+ 添加社交链接' }).click()
    await field(page, 0, 'label').fill('微博')
    await field(page, 0, '_other_label').fill('Weibo')
    await field(page, 0, 'url').fill('https://weibo.example')
    await saveAndPublish(page)
    await page.reload()
    expect(await apiRows(page)).toMatchObject([{ label: { zh: '微博', en: 'Weibo' }, url: 'https://weibo.example' }])

    // Only the English copy changes.
    await expect(field(page, 0, 'url')).toHaveValue('https://weibo.example')
    await field(page, 0, '_other_label').fill('Weibo Official')
    await saveAndPublish(page)
    await page.reload()

    await expect(field(page, 0, 'url')).toHaveValue('https://weibo.example')
    expect(await apiRows(page)).toMatchObject([{ label: { zh: '微博', en: 'Weibo Official' }, url: 'https://weibo.example' }])
  })

  test('P2) a duplicated row edited in English only saves without a 409 and stays paired', async ({ page, baseURL }) => {
    page.setDefaultTimeout(15_000)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await signIn(page, baseURL!)
    await openSettings(page)
    await resetRows(page, baseURL!)
    await page.reload()

    await page.getByRole('button', { name: '+ 添加社交链接' }).click()
    await field(page, 0, 'label').fill('微博')
    await field(page, 0, '_other_label').fill('Weibo')
    await field(page, 0, 'url').fill('https://weibo.example')
    await saveAndPublish(page)
    await page.reload()

    // Duplicate the row through its menu and save the copy: no 409 on this save either.
    await page.locator('.array-field__row').nth(0).locator('.array-actions').click()
    await page.locator('.popup__content').getByRole('button', { name: /^复制$/ }).click()
    await expect(page.getByText('社交链接 02', { exact: true })).toBeVisible()
    await saveAndPublish(page)
    await page.reload()
    expect(await apiRows(page)).toHaveLength(2)

    // Only the English copy of the duplicate changes.
    await expect(field(page, 1, 'label')).toHaveValue('微博')
    await field(page, 1, '_other_label').fill('Weibo Copy')
    await saveAndPublish(page)
    await page.reload()

    expect(await apiRows(page)).toMatchObject([
      { label: { zh: '微博', en: 'Weibo' }, url: 'https://weibo.example' },
      { label: { zh: '微博', en: 'Weibo Copy' }, url: 'https://weibo.example' },
    ])
    await expect(field(page, 1, 'url')).toHaveValue('https://weibo.example')
  })

  test('P2 (QA sequence) duplicating a saved row and renaming the copy English in one save keeps the copy', async ({ page, baseURL }) => {
    page.setDefaultTimeout(15_000)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await signIn(page, baseURL!)
    await openSettings(page)
    await resetRows(page, baseURL!)
    await page.reload()

    await page.getByRole('button', { name: '+ 添加社交链接' }).click()
    await field(page, 0, 'label').fill('微博')
    await field(page, 0, '_other_label').fill('Weibo')
    await field(page, 0, 'url').fill('https://weibo.example')
    await saveAndPublish(page)
    await page.reload()

    // Duplicate and rename the copy's English in the same breath: no save of the copy first.
    await page.locator('.array-field__row').nth(0).locator('.array-actions').click()
    await page.locator('.popup__content').getByRole('button', { name: /^复制$/ }).click()
    await expect(page.getByText('社交链接 02', { exact: true })).toBeVisible()
    await field(page, 1, '_other_label').fill('Weibo Copy')
    await saveAndPublish(page)
    await page.reload()

    expect(await apiRows(page)).toMatchObject([
      { label: { zh: '微博', en: 'Weibo' }, url: 'https://weibo.example' },
      { label: { zh: '微博', en: 'Weibo Copy' }, url: 'https://weibo.example' },
    ])
  })

  test('the row-action button is a 44x44 thumb target at 390/767px, and desktop at 768px', async ({ page, baseURL }) => {
    page.setDefaultTimeout(15_000)
    await signIn(page, baseURL!)
    await openSettings(page)
    await resetRows(page, baseURL!)
    await page.reload()
    await page.getByRole('button', { name: '+ 添加社交链接' }).click()
    await expect(page.getByText('社交链接 01', { exact: true })).toBeVisible()

    const buttonBox = async (width: number) => {
      await page.setViewportSize({ width, height: 844 })
      await page.waitForTimeout(400)
      return page.locator('.array-field__row').nth(0).locator('.array-actions__button').boundingBox()
    }

    // 390 and 767: the button itself is at least 44x44, and its very bottom edge still opens the menu.
    for (const width of [390, 767]) {
      const box = await buttonBox(width)
      expect(box).not.toBeNull()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
      await page.keyboard.press('Escape')
      await page.locator('.array-field__row').nth(0).locator('.array-actions__button').click({ position: { x: box!.width / 2, y: box!.height - 2 } })
      await expect(page.locator('.popup__content').getByRole('button', { name: /^复制$/ })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('.popup__content')).toHaveCount(0)
    }

    // 768: the narrow rules are off and the button matches the desktop reference size.
    const desktop = await buttonBox(1024)
    const at768 = await buttonBox(768)
    expect(desktop).not.toBeNull()
    expect(at768).not.toBeNull()
    expect(Math.abs(at768!.height - desktop!.height)).toBeLessThan(0.5)
    expect(at768!.height).toBeLessThan(44)
  })
})

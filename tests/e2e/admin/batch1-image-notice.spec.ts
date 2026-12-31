import { expect, type Locator, type Page } from '@playwright/test'
import { join } from 'node:path'
import { test } from './archive-fixtures'
import { createMfaApiContext, signInPageWithMfaSession } from './mfa-helpers'

// What the form of a biography event says about the image still linked to it, and whether the image can then be deleted.
// With YYH_SCREENSHOTS set to a directory, each state is also photographed at 1280 and 320 pixels wide.

const text = {
  en: {
    publicBefore: (id: number) => `An image (ID ${id}) is still linked to this event. It is no longer shown on the timeline. To delete the image, remove it here, then publish this event.`,
    publicAfter: 'Image removed. This takes effect when you publish the event.',
    draftBefore: (id: number) => `An image (ID ${id}) is still linked in the draft of this event. It is not shown on the timeline. After you remove it and save the draft, the image can be deleted if nothing else uses it.`,
    draftAfter: 'Image removed. This takes effect when you save the draft.',
    saved: 'Image removed and saved.',
    unknown: 'The publication status of this event could not be loaded. Reload the page and try again.',
    remove: 'Remove image', saveDraft: 'Save Draft', publishWindow: 'Publish…', englishChoice: /^English/, chineseChoice: /^Chinese/, publishEnglish: 'Publish English',
  },
  zh: {
    publicBefore: (id: number) => `仍有一张图片（ID ${id}）关联在这个事件上。它不再显示在时间线上。要删除这张图片，请先在这里移除，再发布这个事件。`,
    publicAfter: '图片已移除。发布这个事件后才生效。',
    draftBefore: (id: number) => `仍有一张图片（ID ${id}）关联在这个事件的草稿里。它不会显示在时间线上。移除并保存草稿后，如果别处没有用到，就可以删除这张图片。`,
    draftAfter: '图片已移除，保存草稿后生效。',
    saved: '图片已移除并保存。',
    unknown: '暂时读不到这个事件的发布状态，请刷新页面重试。',
    remove: '移除图片', saveDraft: '保存草稿', publishWindow: '发布…', englishChoice: /^英文/, chineseChoice: /^中文/, publishEnglish: '发布英文',
  },
} as const
type Ui = keyof typeof text

async function signIn(page: Page) {
  await signInPageWithMfaSession(page, 'editor')
}

async function useInterface(page: Page, ui: Ui) {
  await page.goto('/admin/collections/biographyEvents')
  await page.getByRole('combobox', { name: /Interface language|界面语言/ }).selectOption(ui)
  await expect(page.locator('html')).toHaveAttribute('lang', ui)
}

const field = (page: Page) => page.locator('[data-retired-image], [data-retired-image-removed], [data-retired-image-unknown]')
const removed = (page: Page) => page.locator('[data-retired-image-removed]')

async function save(page: Page, ui: Ui) {
  const button = page.getByRole('button', { name: text[ui].saveDraft, exact: true })
  await expect(button).toBeEnabled()
  await Promise.all([page.waitForResponse((response) => response.request().method() === 'PATCH' && response.ok()), button.click()])
  await expect(button).toBeDisabled()
}

// Publishing opens a window in which the languages to publish are chosen. Only English is chosen here.
async function chooseEnglish(page: Page, ui: Ui) {
  await page.getByRole('button', { name: text[ui].publishWindow, exact: true }).click()
  const checkbox = page.getByRole('dialog').getByRole('checkbox', { name: text[ui].englishChoice })
  if (!(await checkbox.isChecked())) await checkbox.check()
  const chinese = page.getByRole('dialog').getByRole('checkbox', { name: text[ui].chineseChoice })
  if (await chinese.isChecked()) await chinese.uncheck()
  return page.getByRole('dialog').getByRole('button', { name: text[ui].publishEnglish, exact: true })
}

async function shoot(page: Page, name: string, target: Locator) {
  const directory = process.env.YYH_SCREENSHOTS
  if (!directory) return
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 700 : 800 })
    await target.scrollIntoViewIfNeeded()
    // Nothing of the notice may run past the edge of the screen.
    const overflow = await target.evaluate((element) => element.getBoundingClientRect().right - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.screenshot({ path: join(directory, `${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 800 })
}

const deleteImage = async (
  playwright: Parameters<typeof createMfaApiContext>[0],
  baseURL: string,
  headers: Record<string, string>,
  image: number,
) => {
  // The event remains edited by an editor; deletion now requires a separate admin.
  const adminReq = await createMfaApiContext(playwright, baseURL, 'admin')
  try {
    return await adminReq.delete(`/api/media/${image}`, { headers })
  } finally {
    await adminReq.dispose()
  }
}

for (const ui of ['en', 'zh'] as const) {
  test.describe(`the image of a biography event, in ${ui === 'en' ? 'English' : 'Chinese'}`, () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page)
      await useInterface(page, ui)
    })
    test.afterEach(async ({ page }) => { await useInterface(page, 'en') })

    test('an event that was never published: removing and saving frees the image at once', async ({ cms, page, playwright, baseURL }) => {
      test.setTimeout(120_000)
      const image = await cms.upload(`notice-draft-${ui}.webp`, 'Notice draft')
      const event = await cms.create('biographyEvents', { title: `Notice Draft ${ui}`, dateValue: '1991', datePrecision: 'year', image }, '?draft=true&locale=en')
      expect((await deleteImage(playwright, baseURL!, cms.headers, image)).status()).toBe(409)
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await expect(field(page)).toContainText(text[ui].draftBefore(image))
      await shoot(page, `never-published-before-${ui}`, field(page))

      await page.getByRole('button', { name: text[ui].remove }).click()
      await expect(removed(page)).toHaveText(text[ui].draftAfter)
      await expect(removed(page)).toHaveAttribute('role', 'status')
      await expect(removed(page)).toBeFocused()
      await expect(page.getByRole('button', { name: text[ui].remove })).toHaveCount(0)
      await shoot(page, `never-published-removed-${ui}`, removed(page))

      await save(page, ui)
      await expect(removed(page)).toHaveText(text[ui].saved)
      await shoot(page, `never-published-saved-${ui}`, removed(page))
      await page.reload()
      await expect(page.getByRole('textbox', { name: /^Title|^标题/ }).first()).toBeVisible()
      await expect(field(page)).toHaveCount(0)
      expect((await deleteImage(playwright, baseURL!, cms.headers, image)).status()).toBe(200)
    })

    // Opening the publish window saves the draft first. When that save fails, nothing was saved, and the notice must not say it was.
    test('an event whose draft cannot be saved: the removal is not shown as saved', async ({ cms, page, playwright, baseURL }) => {
      test.setTimeout(120_000)
      const image = await cms.upload(`notice-rejected-${ui}.webp`, 'Notice rejected')
      const event = await cms.create('biographyEvents', { title: `Notice Rejected ${ui}`, dateValue: '1996', datePrecision: 'year', image }, '?draft=true&locale=en')
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await expect(field(page)).toContainText(text[ui].draftBefore(image))
      await page.getByRole('button', { name: text[ui].remove }).click()
      await expect(removed(page)).toHaveText(text[ui].draftAfter)

      await page.route('**/api/biographyEvents/*', (route) => route.request().method() === 'PATCH'
        ? route.fulfill({ status: 400, contentType: 'application/json', body: '{"errors":[{"message":"rejected"}]}' })
        : route.continue())
      const rejected = page.waitForResponse((response) => response.request().method() === 'PATCH' && !response.ok())
      await page.getByRole('button', { name: text[ui].publishWindow, exact: true }).click()
      await rejected
      await page.waitForTimeout(1500)
      await expect(removed(page)).toHaveText(text[ui].draftAfter)
      expect((await deleteImage(playwright, baseURL!, cms.headers, image)).status()).toBe(409)
    })

    // An event that cannot be published yet still has its draft saved by the window, and the removal is then saved for real.
    test('an event that cannot be published yet: the publish window saves the removal, and the notice says so', async ({ cms, page, playwright, baseURL }) => {
      test.setTimeout(120_000)
      const image = await cms.upload(`notice-unpublishable-${ui}.webp`, 'Notice unpublishable')
      // No date: the draft can be saved, but the event cannot be published.
      const event = await cms.create('biographyEvents', { title: `Notice Unpublishable ${ui}`, image }, '?draft=true&locale=en')
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await page.getByRole('button', { name: text[ui].remove }).click()
      await expect(removed(page)).toHaveText(text[ui].draftAfter)
      await page.getByRole('button', { name: text[ui].publishWindow, exact: true }).click()
      await expect(page.getByRole('dialog').getByRole('checkbox', { name: text[ui].englishChoice })).toBeDisabled()
      await expect(removed(page)).toHaveText(text[ui].saved)
      expect((await deleteImage(playwright, baseURL!, cms.headers, image)).status()).toBe(200)
    })

    test('an event whose removal is saved: editing the title does not take the saved notice back', async ({ cms, page }) => {
      test.setTimeout(120_000)
      const image = await cms.upload(`notice-edit-${ui}.webp`, 'Notice edit')
      const event = await cms.create('biographyEvents', { title: `Notice Edit ${ui}`, dateValue: '1994', datePrecision: 'year', image }, '?draft=true&locale=en')
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await page.getByRole('button', { name: text[ui].remove }).click()
      await save(page, ui)
      await expect(removed(page)).toHaveText(text[ui].saved)

      const title = page.getByRole('textbox', { name: /^Title|^标题/ }).first()
      await title.fill(`Notice Edit again ${ui}`)
      await expect(page.getByRole('button', { name: text[ui].saveDraft, exact: true })).toBeEnabled()
      await expect(removed(page)).toHaveText(text[ui].saved)
    })

    test('a public event: the removal waits for publication, before and after a reload, and ends with it', async ({ cms, page, playwright, baseURL }) => {
      test.setTimeout(150_000)
      const image = await cms.upload(`notice-public-${ui}.webp`, 'Notice public')
      const event = await cms.publish('biographyEvents', { title: `Notice Public ${ui}`, dateValue: '1992', datePrecision: 'year', image }, `公开通知 ${ui}`)
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await expect(field(page)).toContainText(text[ui].publicBefore(image))
      await shoot(page, `public-before-${ui}`, field(page))

      // From the keyboard: the button takes focus, Enter removes, and the line that replaces it is read out.
      await page.getByRole('button', { name: text[ui].remove }).focus()
      await page.keyboard.press('Enter')
      await expect(removed(page)).toHaveText(text[ui].publicAfter)
      await expect(removed(page)).toBeFocused()
      await shoot(page, `public-removed-${ui}`, removed(page))

      await save(page, ui)
      await expect(removed(page)).toHaveText(text[ui].publicAfter)
      await page.reload()
      await expect(removed(page)).toHaveText(text[ui].publicAfter)
      await expect(removed(page)).not.toBeFocused()
      await shoot(page, `public-after-reload-${ui}`, removed(page))
      expect((await deleteImage(playwright, baseURL!, cms.headers, image)).status()).toBe(409)

      // Publishing ends the wait, without a reload.
      await (await chooseEnglish(page, ui)).click()
      await expect(field(page)).toHaveCount(0)
      expect((await deleteImage(playwright, baseURL!, cms.headers, image)).status()).toBe(200)
    })

    test('an event that was withdrawn: removing and saving frees the image', async ({ cms, page, playwright, baseURL }) => {
      test.setTimeout(120_000)
      const image = await cms.upload(`notice-withdrawn-${ui}.webp`, 'Notice withdrawn')
      const event = await cms.publish('biographyEvents', { title: `Notice Withdrawn ${ui}`, dateValue: '1993', datePrecision: 'year', image }, `撤下通知 ${ui}`)
      await cms.update(`/api/biographyEvents/${event}?locale=en&unpublishAllLocales=true`, { _status: 'draft' })
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await expect(field(page)).toContainText(text[ui].draftBefore(image))
      await shoot(page, `withdrawn-before-${ui}`, field(page))
      await page.getByRole('button', { name: text[ui].remove }).click()
      await expect(removed(page)).toHaveText(text[ui].draftAfter)
      await save(page, ui)
      await expect(removed(page)).toHaveText(text[ui].saved)
      expect((await deleteImage(playwright, baseURL!, cms.headers, image)).status()).toBe(200)
    })

    test('an event public in one language only counts as public', async ({ cms, page }) => {
      test.setTimeout(120_000)
      const image = await cms.upload(`notice-chinese-${ui}.webp`, 'Notice Chinese only')
      const event = await cms.create('biographyEvents', { title: `Notice Chinese ${ui}`, dateValue: '1994', datePrecision: 'year', image }, '?draft=true&locale=en')
      await cms.update(`/api/biographyEvents/${event}?draft=true&locale=zh`, { title: `仅中文 ${ui}` })
      await cms.update(`/api/biographyEvents/${event}?locale=zh`, { _status: 'published' })
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await expect(field(page)).toContainText(text[ui].publicBefore(image))
      await shoot(page, `one-language-before-${ui}`, field(page))
    })

    test('when the publication status cannot be read, it says so and offers no removal', async ({ cms, page }) => {
      test.setTimeout(120_000)
      const image = await cms.upload(`notice-unknown-${ui}.webp`, 'Notice unknown')
      const event = await cms.publish('biographyEvents', { title: `Notice Unknown ${ui}`, dateValue: '1995', datePrecision: 'year', image }, `未知通知 ${ui}`)
      await page.route('**/api/biographyEvents/*/languages', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"errors":[{"message":"broken"}]}' }))
      await page.goto(`/admin/collections/biographyEvents/${event}`)
      await expect(page.locator('[data-retired-image-unknown]')).toHaveText(text[ui].unknown)
      await expect(page.getByRole('button', { name: text[ui].remove })).toHaveCount(0)
      await shoot(page, `unreadable-${ui}`, page.locator('[data-retired-image-unknown]'))
    })
  })
}

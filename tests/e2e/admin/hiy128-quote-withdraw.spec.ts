import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

type Cms = Parameters<Parameters<typeof test>[2]>[0]['cms']
type Ui = 'en' | 'zh'

const words = {
  en: {
    title: 'Unpublish this quote?', several: 'Unpublish these quotes?', cancel: 'Cancel', confirm: 'Unpublish anyway',
    used: 'Referenced by About Page', failed: 'Save failed', mark: 'Unpublished · Referenced',
  },
  zh: {
    title: '撤回这条金句？', several: '撤回这些金句？', cancel: '取消', confirm: '仍要撤回',
    used: '被简介页引用', failed: '保存失败', mark: '已撤回 · 被引用',
  },
} as const

const quote = async (cms: Cms, marker: string) => {
  const id = await cms.create('quotes', { text: `${marker} English`, _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: `${marker} 中文`, _status: 'published' })
  return id
}

const referOnAbout = async (cms: Cms, ids: number[]) => {
  const response = await cms.request.post('/api/globals/aboutPage?locale=zh', { headers: cms.headers, data: { quotes: ids } })
  expect(response.ok(), await response.text()).toBeTruthy()
}

const status = async (cms: Cms, id: number) => (await (await cms.request.get(`/api/quotes/${id}?draft=false`)).json())._status as string

async function signIn(page: Page, baseURL: string | undefined, ui: Ui) {
  page.setDefaultTimeout(15_000)
  await signInPageWithMfaSession(page, 'editor', String(baseURL))
  await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
  await page.setViewportSize({ width: 1440, height: 900 })
}

async function openQuote(page: Page, id: number) {
  await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
  await page.waitForLoadState('networkidle')
}

const menu = (page: Page) => page.locator('.doc-controls__popup button').first()

async function chooseUnpublish(page: Page) {
  await menu(page).click()
  await page.locator('#action-unpublish').click()
}

test.describe.configure({ timeout: 120_000 })

test.afterEach(async ({ cms }) => { await referOnAbout(cms, []) })

for (const ui of ['en', 'zh'] as const) {
  test(`asks before a referenced quote is withdrawn, with the keyboard kept inside (${ui})`, async ({ cms, page, baseURL }) => {
    const id = await quote(cms, `HIY128 ask ${ui}`)
    await referOnAbout(cms, [id])
    await signIn(page, baseURL, ui)
    await openQuote(page, id)
    await expect(page.getByText(words[ui].used, { exact: true })).toBeVisible()

    const dialog = page.getByRole('alertdialog', { name: words[ui].title })
    const cancel = dialog.getByRole('button', { name: words[ui].cancel, exact: true })
    const confirm = dialog.getByRole('button', { name: words[ui].confirm, exact: true })

    await chooseUnpublish(page)
    await expect(cancel).toBeFocused()
    for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key)
      expect(await page.evaluate(() => {
        const active = document.activeElement
        return active === document.body || Boolean(active?.closest('[role=alertdialog]'))
      })).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(menu(page)).toBeFocused()
    expect(await status(cms, id)).toBe('published')

    // Cancel does the same, reached and pressed from the keyboard.
    await page.keyboard.press('Enter')
    await page.locator('#action-unpublish').focus()
    await page.keyboard.press('Enter')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(menu(page)).toBeFocused()
    expect(await status(cms, id)).toBe('published')

    await chooseUnpublish(page)
    await confirm.click()
    await expect.poll(() => status(cms, id)).toBe('draft')
    await expect(menu(page)).toBeFocused()
    await expect(page.getByText(words[ui].used, { exact: true })).toHaveCount(0)
  })

  test(`cancels on one Escape inside the drawer of the about page, which keeps the keyboard (${ui})`, async ({ cms, page, baseURL }) => {
    const id = await quote(cms, `HIY128 drawer ${ui}`)
    await referOnAbout(cms, [id])
    await signIn(page, baseURL, ui)
    await page.goto('/admin/globals/aboutPage?locale=zh')
    await page.waitForLoadState('networkidle')
    await page.locator('#field-quotes').getByRole('button', { name: /^(Edit|编辑) / }).click()
    const drawer = page.locator('.doc-drawer.drawer--is-open, dialog.doc-drawer[open]').first()
    await expect(drawer.locator('.doc-controls__popup button').first()).toBeVisible()
    await drawer.locator('.doc-controls__popup button').first().click()
    await page.locator('#action-unpublish').click()
    const dialog = page.getByRole('alertdialog', { name: words[ui].title })
    await expect(dialog.getByRole('button', { name: words[ui].cancel, exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(drawer).toBeVisible()
    await expect(drawer.locator('.doc-controls__popup button').first()).toBeFocused()
    for (let n = 0; n < 40; n++) await page.keyboard.press('Tab')
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.doc-drawer')))).toBe(true)
    expect(await status(cms, id)).toBe('published')
  })

  test(`withdraws an unreferenced quote without asking (${ui})`, async ({ cms, page, baseURL }) => {
    const other = await quote(cms, `HIY128 other ${ui}`)
    const id = await quote(cms, `HIY128 free ${ui}`)
    await referOnAbout(cms, [other])
    await signIn(page, baseURL, ui)
    await openQuote(page, id)
    await expect(page.getByText(words[ui].used, { exact: true })).toHaveCount(0)
    await chooseUnpublish(page)
    await expect.poll(() => status(cms, id)).toBe('draft')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.locator('.confirmation-modal')).toHaveCount(0)
  })

  test(`names every withdrawn quote when the about page cannot be saved (${ui})`, async ({ cms, page, baseURL }) => {
    const first = await quote(cms, `A${ui}`)
    const second = await quote(cms, `B${ui}`)
    await referOnAbout(cms, [first, second])
    for (const id of [first, second]) await cms.update(`/api/quotes/${id}?unpublishAllLocales=true`, { _status: 'draft' })
    await signIn(page, baseURL, ui)
    await page.goto('/admin/globals/aboutPage?locale=zh')
    await page.waitForLoadState('networkidle')

    const marks = page.getByText(words[ui].mark, { exact: true })
    await expect(marks).toHaveCount(2)
    await page.locator('#field-title').fill(`HIY128 ${ui}`)
    const answer = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/globals/aboutPage')
    await page.locator('#action-save').click()
    expect((await answer).status()).toBe(400)

    const alert = page.getByRole('alert').filter({ hasText: words[ui].failed })
    const names = [first, second].map((id, index) => {
      const text = `${index ? 'B' : 'A'}${ui} ${ui === 'en' ? 'English' : '中文'}`
      return ui === 'en' ? `“${text}” (quotes #${id})` : `「${text}」（quotes #${id}）`
    })
    for (const name of names) await expect(alert).toContainText(name)
    await page.screenshot({ path: `test-results/hiy128/about-several-${ui}.png` })
    // Payload checks the form again after a refusal; the reason must stay until it is put right.
    await page.waitForLoadState('networkidle')
    await expect(alert).toBeVisible()
    await expect(page.locator('#field-title')).toHaveValue(`HIY128 ${ui}`)
    await expect(marks).toHaveCount(2)

    await cms.update(`/api/quotes/${first}?locale=en`, { _status: 'published' })
    await cms.update(`/api/quotes/${second}?locale=en`, { _status: 'published' })
    await page.locator('#action-save').click()
    await expect(alert).toHaveCount(0)
    await expect(marks).toHaveCount(0)
  })

  test(`asks once for a list withdrawal that includes referenced quotes (${ui})`, async ({ cms, page, baseURL }) => {
    const marker = `HIY128bulk${ui}`
    const used = await quote(cms, `${marker} used`)
    const free = await quote(cms, `${marker} free`)
    await referOnAbout(cms, [used])
    await signIn(page, baseURL, ui)
    await page.goto(`/admin/collections/quotes?search=${marker}`)
    await page.waitForLoadState('networkidle')
    await expect(page.locator('table tbody tr')).toHaveCount(2)

    const start = async () => {
      if (!await page.locator('#select-all').isChecked()) await page.locator('#select-all').check()
      await page.getByRole('button', { name: ui === 'en' ? 'Unpublish' : '取消发布', exact: true }).click()
      await page.locator('.confirmation-modal #confirm-action').click()
    }
    const dialog = page.getByRole('alertdialog', { name: words[ui].several })

    await start()
    await expect(dialog).toContainText(`quotes #${used}`)
    await expect(dialog).not.toContainText(`quotes #${free}`)
    await expect(dialog.getByRole('button', { name: words[ui].cancel, exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.confirmation-modal')).toHaveCount(0)
    expect([await status(cms, used), await status(cms, free)]).toEqual(['published', 'published'])

    await start()
    await dialog.getByRole('button', { name: words[ui].confirm, exact: true }).click()
    await expect.poll(async () => [await status(cms, used), await status(cms, free)]).toEqual(['draft', 'draft'])
  })

  for (const width of [320, 390, 768, 1024, 1440]) {
    test(`fits the dialog and the save error at ${width}px (${ui})`, async ({ cms, page, baseURL }) => {
      const id = await quote(cms, `A sorrowful soul’s longing for beauty, this is my painting ${ui}${width}`)
      await referOnAbout(cms, [id])
      await signIn(page, baseURL, ui)
      await page.setViewportSize({ width, height: 800 })
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      await openQuote(page, id)
      await chooseUnpublish(page)
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      const box = (await dialog.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      const [first, second] = await Promise.all((await dialog.getByRole('button').all()).map(async (button) => (await button.boundingBox())!))
      if (width < 768) {
        expect(second.y).toBeGreaterThanOrEqual(first.y + first.height)
        for (const button of [first, second]) expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44)
      }
      expect(await overflow()).toBe(0)
      await page.screenshot({ path: `test-results/hiy128/dialog-${ui}-${width}.png` })
      await dialog.getByRole('button', { name: words[ui].confirm, exact: true }).click()
      await expect.poll(() => status(cms, id)).toBe('draft')

      await page.goto('/admin/globals/aboutPage?locale=zh')
      await page.waitForLoadState('networkidle')
      await page.locator('#field-title').fill(`HIY128 ${ui} ${width}`)
      await page.locator('#action-save').click()
      const alert = page.getByRole('alert').filter({ hasText: words[ui].failed })
      await expect(alert).toContainText(`quotes #${id}`)
      expect(await overflow()).toBe(0)
      // The toast of the refusal would cover part of the page in the picture.
      await page.locator('[data-sonner-toaster]').evaluateAll((toasts) => toasts.forEach((toast) => toast.remove()))
      await alert.scrollIntoViewIfNeeded()
      await page.screenshot({ path: `test-results/hiy128/about-${ui}-${width}.png` })
      await page.getByText(words[ui].mark, { exact: true }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: `test-results/hiy128/field-${ui}-${width}.png` })
    })
  }
}

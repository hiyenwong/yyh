import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { test } from './archive-fixtures'
import { createMfaApiContext, enrollAndSignInNewUser, signInPageWithMfaSession } from './mfa-helpers'

const headers = (page: Page) => page.locator('table thead th')
const rowByText = (page: Page, text: string) => page.locator('table tbody tr', { hasText: text }).first()

async function setUiLanguage(page: Page, language: 'en' | 'zh') {
  const picker = page.getByRole('combobox', { name: /Interface language|界面语言/ })
  if ((await picker.inputValue()) !== language) {
    await picker.selectOption(language)
    await expect(page.locator('html')).toHaveAttribute('lang', language)
  }
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }))
  expect(dims.scroll, `${label} (scroll=${dims.scroll}, client=${dims.client})`).toBeLessThanOrEqual(dims.client)
}

test('HIY-60 A02/HIY-48: Media list columns, links, permission isolation, zero 403, EN/ZH and 1440/390 layout', async ({ cms, page, browser, playwright, baseURL }) => {
  test.setTimeout(150_000)
  const adminReq = await createMfaApiContext(playwright, baseURL!, 'admin')
  const restrictedEmail = `hiy60-restricted-${Date.now()}@example.test`
  const restrictedPassword = 'hiy60-local-test-password'

  try {
    const createEditor = await adminReq.post('/api/users', {
      headers: cms.headers,
      data: { email: restrictedEmail, newPassword: restrictedPassword, role: 'editor', assignedCollections: ['articles'] },
    })
    expect(createEditor.ok(), await createEditor.text()).toBeTruthy()

    const draftOnlyImg = await cms.upload('hiy60-draft-only.webp', 'Draft only plate')
    await cms.update(`/api/media/${draftOnlyImg}?locale=en`, { caption: 'Draft only caption' })
    await cms.update(`/api/media/${draftOnlyImg}?locale=zh`, { caption: '仅草稿图片说明' })

    const publicImg = await cms.upload('hiy60-public-used.webp', 'Public used plate')
    await cms.update(`/api/media/${publicImg}?locale=en`, { caption: 'Public artwork caption' })
    await cms.update(`/api/media/${publicImg}?locale=zh`, { caption: '公开作品图片说明' })

    const unusedImg = await cms.upload('hiy60-unused.webp', 'Unused plate')
    await cms.update(`/api/media/${unusedImg}?locale=en`, { caption: 'Unused caption' })
    await cms.update(`/api/media/${unusedImg}?locale=zh`, { caption: '未关联图片说明' })

    const draftWorkId = await cms.create('artworks', { title: 'HIY60 SECRET DRAFT WORK', images: [draftOnlyImg] }, '?draft=true&locale=en')
    await cms.publish('artworks', { title: 'HIY60 Public Work', dateValue: '2022', datePrecision: 'year', images: [publicImg] }, 'HIY60 公开作品')
    await cms.publish('exhibitions', { title: 'HIY60 Public Show', startDate: '2022-01-01T00:00:00.000Z', poster: publicImg }, 'HIY60 公开展览')
    expect((await adminReq.post('/api/globals/homePage?draft=true&locale=zh', {
      headers: cms.headers,
      data: { featuredPortrait: draftOnlyImg, _status: 'draft' },
    })).ok()).toBeTruthy()
    expect((await adminReq.post('/api/globals/aboutPage?locale=zh', {
      headers: cms.headers,
      data: { photos: [publicImg] },
    })).ok()).toBeTruthy()

    const badResponses: string[] = []
    page.on('response', (response) => {
      if (response.status() === 403 || response.status() >= 500) {
        badResponses.push(`${response.status()} ${response.url()}`)
      }
    })

    // Admin view: EN & ZH, 1440px & 390px, clickable Thumbnail and Caption links.
    await signInPageWithMfaSession(page, 'admin', baseURL!)
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.goto('/admin/collections/media?limit=100')
    await setUiLanguage(page, 'en')
    await expect(headers(page).first()).toBeVisible()
    expect((await headers(page).allInnerTexts()).map((t) => t.trim()).filter(Boolean).slice(0, 3)).toEqual(['Thumbnail', 'Caption', 'Used in'])

    await expect(rowByText(page, 'hiy60-draft-only').locator('img')).toBeVisible()
    await expect(rowByText(page, 'hiy60-draft-only')).toContainText('Artworks')
    await expect(rowByText(page, 'hiy60-draft-only')).toContainText('Home Page')
    await expect(rowByText(page, 'hiy60-public-used')).toContainText('Artworks')
    await expect(rowByText(page, 'hiy60-public-used')).toContainText('Exhibitions')
    await expect(rowByText(page, 'hiy60-public-used')).toContainText('About Page')
    await expect(rowByText(page, 'hiy60-unused')).toContainText('Unused')
    await expectNoHorizontalOverflow(page, 'admin media list EN 1440')

    // Click Thumbnail link -> Media edit page.
    await rowByText(page, 'hiy60-public-used').locator('[data-media-thumbnail]').locator('xpath=ancestor::a[1]').click()
    await expect(page).toHaveURL(new RegExp(`/admin/collections/media/${publicImg}`))
    await expectNoHorizontalOverflow(page, 'admin media edit EN 1440')

    // Return and click Caption link -> Media edit page.
    await page.goto('/admin/collections/media?limit=100')
    await rowByText(page, 'hiy60-unused').locator('[data-media-caption]').locator('xpath=ancestor::a[1]').click()
    await expect(page).toHaveURL(new RegExp(`/admin/collections/media/${unusedImg}`))

    // Chinese headers & labels at 1440px and 390px.
    await page.goto('/admin/collections/media?limit=100')
    await setUiLanguage(page, 'zh')
    await expect(headers(page).first()).toBeVisible()
    expect((await headers(page).allInnerTexts()).map((t) => t.trim()).filter(Boolean).slice(0, 3)).toEqual(['缩略图', '图片说明', '已关联板块'])
    await expect(rowByText(page, 'hiy60-draft-only')).toContainText('作品')
    await expect(rowByText(page, 'hiy60-draft-only')).toContainText('首页设置')
    await expect(rowByText(page, 'hiy60-public-used')).toContainText('展览')
    await expect(rowByText(page, 'hiy60-public-used')).toContainText('简介设置')
    await expect(rowByText(page, 'hiy60-unused')).toContainText('未使用')
    await expectNoHorizontalOverflow(page, 'admin media list ZH 1440')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/admin/collections/media?limit=100')
    await expect(headers(page).first()).toBeVisible()
    await expectNoHorizontalOverflow(page, 'admin media list ZH 390')
    await setUiLanguage(page, 'en')
    await expectNoHorizontalOverflow(page, 'admin media list EN 390')

    await page.goto(`/admin/collections/media/${publicImg}?locale=zh`)
    await expect(page.locator('#field-alt')).toBeVisible()
    await expectNoHorizontalOverflow(page, 'admin media edit EN 390')
    await setUiLanguage(page, 'zh')
    await expectNoHorizontalOverflow(page, 'admin media edit ZH 390')
    expect(badResponses).toEqual([])

    // Restricted editor context: HIY-48 permission safety (no draft-only leakage, zero 403/500).
    const editorContext = await browser.newContext({ baseURL })
    const editorPage = await editorContext.newPage()
    // HIY-48 gives the users collection `read: isAdmin`, so `/api/users/me` answers 403 for any
    // editor — pre-existing, unrelated to the Media list. Anything else (especially media 403s)
    // must not happen.
    const knownUserMeDeny = (entry: string) => /^403 .*\/api\/users\/me(?:\?|$)/.test(entry)
    const editorBadResponses: string[] = []
    editorPage.on('response', (response) => {
      if (response.status() === 403 || response.status() >= 500) {
        editorBadResponses.push(`${response.status()} ${response.url()}`)
      }
    })
    try {
      await enrollAndSignInNewUser(editorPage, baseURL!, restrictedEmail, restrictedPassword)
      await editorPage.setViewportSize({ width: 1440, height: 960 })
      await editorPage.goto('/admin/collections/media?limit=100')
      await setUiLanguage(editorPage, 'en')
      await expect(rowByText(editorPage, 'hiy60-draft-only')).toContainText('Unused')
      await expect(rowByText(editorPage, 'hiy60-public-used')).toContainText('Artworks')
      await expect(rowByText(editorPage, 'hiy60-public-used')).toContainText('Exhibitions')
      await expect(rowByText(editorPage, 'hiy60-public-used')).toContainText('About Page')
      const bodyText = await editorPage.locator('body').innerText()
      expect(bodyText).not.toContain('HIY60 SECRET DRAFT WORK')
      expect(bodyText).not.toContain(`#${draftWorkId}`)

      await setUiLanguage(editorPage, 'zh')
      await expect(rowByText(editorPage, 'hiy60-draft-only')).toContainText('未使用')
      expect(editorBadResponses.filter((entry) => !knownUserMeDeny(entry))).toEqual([])
    } finally {
      await editorContext.close()
    }
  } finally {
    await adminReq.post('/api/globals/homePage?draft=true&locale=zh', { headers: cms.headers, data: { featuredPortrait: null, _status: 'draft' } }).catch(() => undefined)
    await adminReq.post('/api/globals/aboutPage?locale=zh', { headers: cms.headers, data: { photos: [] } }).catch(() => undefined)
    await adminReq.dispose()
  }
})

test('HIY-60 A03/A04/A05/HIY-16: alt required + description, gallerySection intact, optional credit/copyright, copyright notice', async ({ cms, page, baseURL }) => {
  test.setTimeout(120_000)
  await signInPageWithMfaSession(page, 'admin', baseURL!)
  await page.setViewportSize({ width: 1440, height: 960 })

  // Check EN descriptions & required indicators.
  await page.goto('/admin/collections/media/create?locale=zh')
  await setUiLanguage(page, 'en')
  await expect(page.getByText(/Briefly describe the image for screen readers/i)).toBeVisible()
  await expect(page.getByText('Optional heading for this image in a publication gallery.')).toBeVisible()
  await expect(page.locator('#field-copyright').locator('xpath=ancestor::div[contains(@class,"field-type")][1]')).toContainText('Not shown on website')
  await expect(page.locator('#field-credit').locator('xpath=ancestor::div[contains(@class,"field-type")][1]')).not.toContainText('Not shown on website')

  // Check ZH descriptions.
  await setUiLanguage(page, 'zh')
  await expect(page.getByText(/用于无障碍读屏说明/)).toBeVisible()
  await expect(page.getByText('可为这张图片指定出版物图册中的区块标题。')).toBeVisible()
  await expect(page.locator('#field-copyright').locator('xpath=ancestor::div[contains(@class,"field-type")][1]')).toContainText('前台暂不显示')
  await expect(page.locator('#field-credit').locator('xpath=ancestor::div[contains(@class,"field-type")][1]')).not.toContainText('前台暂不显示')

  // A03: Uploading with empty alt is refused.
  const pngBuffer = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#68665c' } }).png().toBuffer()
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'hiy60-form-test.png', mimeType: 'image/png', buffer: pngBuffer })
  await page.getByRole('button', { name: /^(保存并公开|Save and make public)$/ }).click()
  await expect(page).toHaveURL(/\/admin\/collections\/media\/create/)

  // A04 + A05: Save with bilingual alt + gallerySection and EMPTY credit & copyright.
  await page.locator('#field-alt').fill('HIY60 中文替代文字')
  await page.locator('#field-_other_alt').fill('HIY60 English alt text')
  await page.locator('#field-gallerySection').fill('内页')
  await page.locator('#field-_other_gallerySection').fill('Inside pages')
  await page.locator('#field-credit').fill('')
  await page.locator('#field-copyright').fill('')
  await page.getByRole('button', { name: /^(保存并公开|Save and make public)$/ }).click()
  await expect(page).toHaveURL(/\/admin\/collections\/media\/\d+/)
  const id = Number(/\/media\/(\d+)/.exec(page.url())?.[1])
  const created = await (await cms.request.get(`/api/media/${id}?locale=all&depth=0`)).json()
  expect(created.alt).toMatchObject({ zh: 'HIY60 中文替代文字', en: 'HIY60 English alt text' })
  expect(created.gallerySection).toMatchObject({ zh: '内页', en: 'Inside pages' })
  expect(created.credit ?? null).toBeNull()
  expect(created.copyright ?? null).toBeNull()

  // Update caption & gallerySection while keeping credit and copyright empty.
  await page.locator('#field-caption').fill('更新说明')
  await page.locator('#field-_other_caption').fill('Updated caption')
  await page.getByRole('button', { name: /^(保存并公开|Save and make public)$/ }).click()
  await expect.poll(async () => (await (await cms.request.get(`/api/media/${id}?locale=all&depth=0`)).json()).caption)
    .toMatchObject({ zh: '更新说明', en: 'Updated caption' })
})

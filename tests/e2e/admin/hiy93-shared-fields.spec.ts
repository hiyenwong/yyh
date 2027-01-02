import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

type Ui = 'en' | 'zh'

async function openEdit(page: Page, baseURL: string | undefined, path: string, ui: Ui) {
  await signInPageWithMfaSession(page, 'editor', baseURL)
  await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(path)
  await page.waitForLoadState('networkidle')
}

async function publishEnglish(page: Page) {
  await page.locator('#action-save-popup .popup-button, #action-save-popup button').first().click()
  await page.locator('#publish-en').click()
}

for (const ui of ['en', 'zh'] as const) {
  test(`E-01: Quotes stale unmodified page blocks English publish when someone else changed sourceUrl (${ui})`, async ({ cms, page, request, baseURL }) => {
    const id = await cms.create('quotes', { text: 'Public EN', sourceUrl: 'https://pub.example', _status: 'published' }, '?locale=en')
    await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '公开中文', _status: 'published' })
    await cms.update(`/api/quotes/${id}?locale=en&draft=true`, { text: 'English draft' })

    await openEdit(page, baseURL, `/admin/collections/quotes/${id}?locale=zh`, ui)
    await expect(page.locator('#field-sourceUrl')).toHaveValue('https://pub.example')

    // Another session saves a new sourceUrl draft.
    await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { sourceUrl: 'https://unseen-draft.example' })

    await publishEnglish(page)
    const notice = page.locator('[data-operation-notice]')
    await expect(notice).toHaveCount(1)
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(ui === 'zh' ? '发布失败' : 'Publishing failed')
    await expect(notice).toContainText(ui === 'zh' ? '外部出处' : 'Source URL')
    await expect(notice).toContainText(ui === 'zh' ? '这次没有发布任何内容' : 'Nothing was published.')
    await expect(page.locator('[data-sonner-toast]:visible')).toHaveCount(0)

    const live = await (await request.get(`/api/quotes/${id}?locale=all&fallback-locale=null`)).json()
    expect(live.sourceUrl).toBe('https://pub.example')
    expect(live.text.en).toBe('Public EN')
    expect(page.url()).toContain(`/admin/collections/quotes/${id}`)
  })

  test(`E-02: Quotes stale page with Chinese edit triggers HIY-92 partial-conflict when sourceUrl changed (${ui})`, async ({ cms, page, request, baseURL }) => {
    const id = await cms.create('quotes', { text: 'Public EN', sourceUrl: 'https://pub.example', _status: 'published' }, '?locale=en')
    await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '公开中文', _status: 'published' })
    await cms.update(`/api/quotes/${id}?locale=en&draft=true`, { text: 'English draft' })

    await openEdit(page, baseURL, `/admin/collections/quotes/${id}?locale=zh`, ui)
    await page.locator('#field-text').fill('保留的中文输入')
    await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { sourceUrl: 'https://other-editor.example' })

    await publishEnglish(page)
    const notice = page.locator('[data-operation-notice]')
    await expect(notice).toHaveCount(1)
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(ui === 'zh' ? '部分操作完成' : 'Partially completed')
    await expect(notice).toContainText(ui === 'zh' ? '外部出处' : 'Source URL')
    await expect(notice).toContainText(ui === 'zh' ? '这次没有发布任何内容' : 'Nothing was published.')
    await expect(page.locator('[data-sonner-toast]:visible')).toHaveCount(0)

    const live = await (await request.get(`/api/quotes/${id}?locale=all&fallback-locale=null`)).json()
    const draft = await (await cms.request.get(`/api/quotes/${id}?locale=all&draft=true&fallback-locale=null`)).json()
    expect(live.sourceUrl).toBe('https://pub.example')
    expect(live.text.en).toBe('Public EN')
    expect(draft.text.zh).toBe('保留的中文输入')
    expect(draft.sourceUrl).toBe('https://other-editor.example')
    await expect(page.locator('#field-text')).toHaveValue('保留的中文输入')

    // After reviewing the refreshed page, reloading and retrying publishes cleanly.
    await page.reload()
    await page.waitForLoadState('networkidle')
    await expect(page.locator('#field-sourceUrl')).toHaveValue('https://other-editor.example')
    await publishEnglish(page)
    await expect(page.locator('[data-operation-notice]')).toContainText(ui === 'zh' ? '已发布英文。' : 'Published English.')
    const liveAfter = await (await request.get(`/api/quotes/${id}?locale=all&fallback-locale=null`)).json()
    expect(liveAfter.sourceUrl).toBe('https://other-editor.example')
    expect(liveAfter.text.en).toBe('English draft')
    expect(liveAfter.text.zh).toBe('公开中文')
  })

  test(`E-04: HomePage stale Opening tab blocks English publish when Studio/Works/Literature shared fields changed (${ui})`, async ({ cms, page, request, baseURL }) => {
    const imgA = await cms.upload(`hiy93-home-a-${ui}.webp`, 'Portrait A')
    const imgB = await cms.upload(`hiy93-home-b-${ui}.webp`, 'Portrait B')
    const q1 = await cms.create('quotes', { text: `Home Q1 ${ui}`, _status: 'published' }, '?locale=en')
    const q2 = await cms.create('quotes', { text: `Home Q2 ${ui}`, _status: 'published' }, '?locale=en')

    const seedEn = await cms.request.post('/api/globals/homePage?locale=en', {
      headers: cms.headers,
      data: {
        introduction: 'Home Pub EN',
        featuredArtwork: null,
        figureWorks: [],
        abstractWorks: [],
        landscapeWorks: [],
        otherWorks: [],
        featuredExhibitions: [],
        featuredPortrait: imgA,
        quotes: [q1, q2],
        studioEmail: 'pub@example.test',
        _status: 'published',
      },
    })
    expect(seedEn.ok(), await seedEn.text()).toBeTruthy()
    expect((await cms.request.post('/api/globals/homePage?locale=zh&publishSpecificLocale=zh', {
      headers: cms.headers, data: { introduction: '首页公开中文', _status: 'published' },
    })).ok()).toBeTruthy()
    expect((await cms.request.post('/api/globals/homePage?locale=en&draft=true', {
      headers: cms.headers, data: { introduction: 'Home Draft EN' },
    })).ok()).toBeTruthy()

    await openEdit(page, baseURL, '/admin/globals/homePage?locale=zh', ui)
    await expect(page.locator('#field-introduction')).toHaveValue('首页公开中文')

    // Another session updates featuredPortrait, studioEmail and reorders quotes in draft.
    expect((await cms.request.post('/api/globals/homePage?locale=zh&draft=true', {
      headers: cms.headers,
      data: { featuredPortrait: imgB, quotes: [q2, q1], studioEmail: 'other@example.test' },
    })).ok()).toBeTruthy()

    await publishEnglish(page)
    const notice = page.locator('[data-operation-notice]')
    await expect(notice).toHaveCount(1)
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(ui === 'zh' ? '工作室邮箱' : 'Studio Email')
    // The portrait is retired (HIY-66 A25): it is no longer edited, so it is not reported as a conflict.
    await expect(notice).not.toContainText(ui === 'zh' ? '肖像' : 'Featured Portrait')
    await expect(notice).toContainText(ui === 'zh' ? '金句' : 'Quotes')
    await expect(notice).toContainText(ui === 'zh' ? '这次没有发布任何内容' : 'Nothing was published.')

    const live = await (await request.get('/api/globals/homePage?locale=all&depth=0&fallback-locale=null')).json()
    expect(live.studioEmail).toBe('pub@example.test')
    expect(live.featuredPortrait).toBe(imgA)
    expect(live.quotes).toEqual([q1, q2])
    expect(live.introduction.en).toBe('Home Pub EN')
  })
}

test('E-03: Quotes intentional sourceUrl + English edit publishes cleanly without leaking Chinese draft', async ({ cms, page, request, baseURL }) => {
  const id = await cms.create('quotes', { text: 'Public EN', sourceUrl: 'https://old.example', _status: 'published' }, '?locale=en')
  await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '公开中文', _status: 'published' })
  await cms.update(`/api/quotes/${id}?locale=zh&draft=true`, { text: '未发布中文草稿' })

  await openEdit(page, baseURL, `/admin/collections/quotes/${id}?locale=zh`, 'en')
  await page.locator('#field-_other_text').fill('Updated EN')
  await page.locator('#field-sourceUrl').fill('https://intentional.example')
  await publishEnglish(page)

  await expect(page.locator('[data-operation-notice]')).toContainText('Published English.')
  await expect(page.locator('.status__value')).toHaveText('Changed')
  const live = await (await request.get(`/api/quotes/${id}?locale=all&fallback-locale=null`)).json()
  expect(live.sourceUrl).toBe('https://intentional.example')
  expect(live.text.en).toBe('Updated EN')
  expect(live.text.zh).toBe('公开中文')
})

test('E-05: HomePage concurrent draft edit on studioEmail returns 409 and preserves local input', async ({ cms, page, baseURL }) => {
  const seedHome = await cms.request.post('/api/globals/homePage?locale=en', {
    headers: cms.headers,
    data: {
      introduction: 'Home EN',
      featuredArtwork: null,
      figureWorks: [],
      abstractWorks: [],
      landscapeWorks: [],
      otherWorks: [],
      featuredExhibitions: [],
      quotes: [],
      studioEmail: 'start@example.test',
      _status: 'published',
    },
  })
  expect(seedHome.ok(), await seedHome.text()).toBeTruthy()
  await openEdit(page, baseURL, '/admin/globals/homePage?locale=zh', 'zh')

  await page.getByRole('button', { name: '工作室', exact: true }).click()
  try {
    await expect(page.locator('#field-studioEmail')).toHaveValue('start@example.test')

    // Another editor changes studioEmail in draft while this page is open.
    expect((await cms.request.post('/api/globals/homePage?locale=zh&draft=true', {
      headers: cms.headers,
      data: { studioEmail: 'other@example.test' },
    })).ok()).toBeTruthy()

    await page.locator('#field-studioEmail').fill('mine@example.test')
    await page.getByRole('button', { name: '保存草稿' }).click()

    await expect(page.getByText(/共用内容在你打开页面之后被别人改过.*工作室邮箱.*这次没有保存任何内容/)).toBeVisible()
    await expect(page.locator('#field-studioEmail')).toHaveValue('mine@example.test')
    const draft = await (await cms.request.get('/api/globals/homePage?locale=zh&draft=true&depth=0')).json()
    expect(draft.studioEmail).toBe('other@example.test')
  } finally {
    // Payload persists the editor's active tab in payload-preferences; restore Opening tab for subsequent specs.
    await page.getByRole('button', { name: '首屏', exact: true }).click()
    await expect(page.locator('#field-introduction')).toBeVisible()
    await page.waitForLoadState('networkidle')
  }
})

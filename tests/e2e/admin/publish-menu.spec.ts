import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// The publish menu of the records with one status for both languages: quotes and the home page.
type Cms = Parameters<Parameters<typeof test>[2]>[0]['cms']
type Ui = 'en' | 'zh'

interface Subject {
  name: string
  chinese: string
  english: string
  // Public and draft text of both languages, as the record starts each test.
  seed: (cms: Cms) => Promise<string>
  draft: (cms: Cms, id: string, language: 'zh' | 'en', text: string) => Promise<void>
  // The text visitors can read, null when that language has none.
  published: (request: APIRequestContext, id: string, language: 'zh' | 'en') => Promise<string | null>
  address: (id: string) => string
}

const quote: Subject = {
  name: 'quote', chinese: '#field-text', english: '#field-_other_text',
  async seed(cms) {
    const id = await cms.create('quotes', { text: 'Public English', _status: 'published' }, '?locale=en')
    await cms.update(`/api/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '公开中文', _status: 'published' })
    return String(id)
  },
  async draft(cms, id, language, text) { await cms.update(`/api/quotes/${id}?locale=${language}&draft=true`, { text }) },
  async published(request, id, language) {
    const response = await request.get(`/api/quotes/${id}?locale=${language}&fallback-locale=null`)
    return response.ok() ? (await response.json()).text ?? null : null
  },
  address: (id) => `/admin/collections/quotes/${id}?locale=zh`,
}

const home: Subject = {
  name: 'home', chinese: '#field-introduction', english: '#field-_other_introduction',
  async seed(cms) {
    for (const [locale, text] of [['en', 'Public English'], ['zh', '公开中文']] as const) {
      const response = await cms.request.post(`/api/globals/homePage?locale=${locale}&publishSpecificLocale=${locale}`, { headers: cms.headers, data: { introduction: text, figureWorks: [], _status: 'published' } })
      expect(response.ok(), await response.text()).toBeTruthy()
    }
    return ''
  },
  async draft(cms, _id, language, text) {
    const response = await cms.request.post(`/api/globals/homePage?locale=${language}&draft=true`, { headers: cms.headers, data: { introduction: text, figureWorks: [], _status: 'draft' } })
    expect(response.ok(), await response.text()).toBeTruthy()
  },
  async published(request, _id, language) {
    const response = await request.get(`/api/globals/homePage?locale=${language}&fallback-locale=null`)
    return response.ok() ? (await response.json()).introduction ?? null : null
  },
  address: () => '/admin/globals/homePage?locale=zh',
}

async function open(page: Page, baseURL: string | undefined, subject: Subject, id: string, ui: Ui) {
  const login = await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })
  expect(login.ok()).toBeTruthy()
  await page.context().addCookies([{ name: 'payload-lng', value: ui, url: String(baseURL) }])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(subject.address(id))
  await page.waitForLoadState('networkidle')
  await expect(page.locator(subject.chinese)).toBeVisible()
}

const entry = (language: 'zh' | 'en') => `#publish-${language}`
async function choose(page: Page, language: 'zh' | 'en') {
  await page.locator('#action-save-popup .popup-button, #action-save-popup button').first().click()
  await page.locator(entry(language)).click()
}
const statusOf = (page: Page) => page.locator('.status__value')
const errorToast = (page: Page) => page.getByText(/changed by someone else|被别人改过/)

for (const subject of [quote, home]) {
  for (const ui of ['en', 'zh'] as const) {
    for (const unsaved of [false, true]) {
      test(`${subject.name}: publishes English alone from the menu (${ui}, ${unsaved ? 'with' : 'without'} unsaved text)`, async ({ cms, page, request, baseURL }) => {
        test.setTimeout(60_000)
        page.setDefaultTimeout(10_000)
        const id = await subject.seed(cms)
        await subject.draft(cms, id, 'zh', '中文草稿')
        await subject.draft(cms, id, 'en', 'English draft')
        await open(page, baseURL, subject, id, ui)
        if (unsaved) await page.locator(subject.english).fill('Unsaved English')
        await choose(page, 'en')
        const expected = unsaved ? 'Unsaved English' : 'English draft'
        await expect.poll(() => subject.published(request, id, 'en')).toBe(expected)
        // Chinese stays as it was for visitors, and its draft is kept.
        expect(await subject.published(request, id, 'zh')).toBe('公开中文')
        // The page says at once that Chinese still has an unpublished draft.
        await expect(statusOf(page)).toHaveText(ui === 'en' ? 'Changed' : '已更改')
        await expect(page.locator('#action-save')).toBeEnabled()
      })

      test(`${subject.name}: refuses English when someone else saved it since the page opened, and publishes nothing (${ui}, ${unsaved ? 'with' : 'without'} unsaved text)`, async ({ cms, page, request, baseURL }) => {
        test.setTimeout(60_000)
        page.setDefaultTimeout(10_000)
        const id = await subject.seed(cms)
        await subject.draft(cms, id, 'zh', '中文草稿')
        await subject.draft(cms, id, 'en', 'English draft')
        await open(page, baseURL, subject, id, ui)
        await subject.draft(cms, id, 'en', 'Someone else')
        if (unsaved) await page.locator(subject.english).fill('Unsaved English')
        await choose(page, 'en')
        await expect(errorToast(page).first()).toBeVisible()
        expect(await subject.published(request, id, 'en')).toBe('Public English')
        expect(await subject.published(request, id, 'zh')).toBe('公开中文')
      })
    }
  }

  // One page, no reload: the status and the buttons after each step.
  for (const order of [['en', 'zh'], ['zh', 'en']] as const) {
    test(`${subject.name}: status and buttons are right after each step, ${order[0] === 'en' ? 'English' : 'Chinese'} first`, async ({ cms, page, request, baseURL }) => {
      test.setTimeout(60_000)
      page.setDefaultTimeout(10_000)
      const id = await subject.seed(cms)
      await subject.draft(cms, id, 'zh', '中文草稿')
      await subject.draft(cms, id, 'en', 'English draft')
      await open(page, baseURL, subject, id, 'en')
      await expect(statusOf(page)).toHaveText('Changed')
      await expect(page.locator('#action-save')).toBeEnabled()
      const [first, second] = order
      const text = { zh: '中文草稿', en: 'English draft' }
      await choose(page, first)
      await expect.poll(() => subject.published(request, id, first)).toBe(text[first])
      expect(await subject.published(request, id, second)).toBe(second === 'zh' ? '公开中文' : 'Public English')
      await expect(statusOf(page)).toHaveText('Changed')
      await expect(page.locator('#action-save')).toBeEnabled()
      await choose(page, second)
      await expect.poll(() => subject.published(request, id, second)).toBe(text[second])
      await expect(statusOf(page)).toHaveText('Published')
      await expect(page.locator('#action-save')).toBeDisabled()
      // The first language is still what it was.
      expect(await subject.published(request, id, first)).toBe(text[first])
    })
  }
}

import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'

// Admin feedback A01: works, taxonomy, exhibitions, articles, publications, life events, media.
// The feedback did not mention quotes and users; they follow media, quotes first. Users are admin-only
// and the translation reviews collection is hidden, so neither appears for an editor.
const zh = ['作品', '分类词条', '展览', '文章', '出版物', '生平事件', '媒体', '金句']
const en = ['Artworks', 'Taxonomy Terms', 'Exhibitions', 'Articles', 'Publications', 'Biography Events', 'Media', 'Quotes']
const accounts = [
  { role: 'editor', password: () => process.env.E2E_EDITOR_PASSWORD ?? '', extra: { zh: [], en: [] } },
  { role: 'admin', password: () => process.env.E2E_ADMIN_PASSWORD ?? '', extra: { zh: ['用户'], en: ['Users'] } },
] as const

// Signs in through the API (sharing the page's cookies) so the check does not depend on when the login form hydrates.
async function signIn(page: Page, role: string, password: string, language: 'zh' | 'en', origin: string) {
  const login = await page.request.post('/api/users/login', {
    headers: { Origin: origin },
    data: { email: `${role}@example.test`, password },
  })
  expect(login.ok()).toBeTruthy()
  await page.goto('/admin')
  const picker = page.getByRole('combobox', { name: /Interface language|界面语言/ })
  await picker.selectOption(language)
  await expect(page.locator('html')).toHaveAttribute('lang', language)
  await expect(picker).toHaveValue(language)
}

for (const { role, password, extra } of accounts) {
  for (const language of ['zh', 'en'] as const) {
    test(`orders the ${role} dashboard cards and sidebar in ${language}`, async ({ page, baseURL }) => {
      await signIn(page, role, password(), language, baseURL ?? '')
      const expected = [...(language === 'zh' ? zh : en), ...extra[language]]
      const prefix = language === 'zh' ? '显示所有 ' : 'Show all '

      const cards = await page.locator(`a[aria-label^="${prefix}"]`)
        .evaluateAll((links, start) => links.map((link) => link.getAttribute('aria-label')?.slice(start.length)), prefix)
      expect(cards).toEqual(expected)

      const sidebar = await page.getByRole('navigation').getByRole('link').allInnerTexts()
      expect(sidebar.filter((text) => expected.includes(text))).toEqual(expected)
    })
  }
}

import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

for (const ui of ['en', 'zh']) for (const outcome of ['partial', 'success', 'failure']) {
  test(`HIY-92 ${outcome} gives one aggregate notice in ${ui}`, async ({ cms, page, baseURL, request }) => {
    const id = await cms.create('quotes', { text: 'Public English', _status: 'published' }, '?locale=en')
    await cms.update(`/api/quotes/${id}?locale=zh`, { text: '公开中文', _status: 'published' })
    await cms.update(`/api/quotes/${id}?locale=en&draft=true`, { text: 'English draft' })
    expect((await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })).ok()).toBeTruthy()
    await page.context().addCookies([{ name: 'payload-lng', value: ui, url: baseURL! }])
    await page.goto(`/admin/collections/quotes/${id}?locale=zh`)
    await page.waitForLoadState('networkidle')
    if (outcome !== 'failure') await page.locator('#field-text').fill('保留的中文输入')
    if (outcome === 'failure') await cms.update(`/api/quotes/${id}?locale=en&draft=true`, { text: 'Someone else' })
    if (outcome === 'partial') await page.route(`**/api/quotes/${id}?**`, async route => {
      if (new URL(route.request().url()).searchParams.get('publishSpecificLocale') === 'en' && route.request().method() === 'PATCH') {
        await cms.update(`/api/quotes/${id}?locale=en&draft=true`, { text: 'Someone else' })
      }
      await route.continue()
    })
    await page.locator('#action-save-popup button').first().click()
    await page.locator('#publish-en').click()
    const notice = page.locator('[data-operation-notice]')
    await expect(notice).toHaveCount(1)
    await expect(notice).toBeVisible()
    if (outcome === 'partial') {
      await expect(notice).toContainText(ui === 'zh' ? '部分操作完成' : 'Partially completed')
      await expect(notice).toContainText(ui === 'zh' ? '中文草稿已保存；英文未发布：存在发布冲突。' : 'Chinese draft saved. English was not published due to a publishing conflict.')
      await expect(notice).toContainText(ui === 'zh' ? '引文' : 'Quote')
    } else await expect(notice).toContainText(outcome === 'success' ? (ui === 'zh' ? '已发布英文。' : 'Published English.') : (ui === 'zh' ? '发布失败' : 'Publishing failed'))
    await expect(page.locator('[data-sonner-toast]:visible')).toHaveCount(0)
    const live = await (await request.get(`/api/quotes/${id}?locale=all&fallback-locale=null`)).json()
    const draft = await (await cms.request.get(`/api/quotes/${id}?locale=all&draft=true&fallback-locale=null`)).json()
    expect(live.text.zh).toBe('公开中文')
    expect(live.text.en).toBe(outcome === 'success' ? 'English draft' : 'Public English')
    expect(draft.text.zh).toBe(outcome === 'failure' ? '公开中文' : '保留的中文输入')
    await expect(page.locator('#field-text')).toHaveValue(outcome === 'failure' ? '公开中文' : '保留的中文输入')
    await expect(page.locator('#field-_other_text')).toHaveValue('English draft')
    expect(page.url()).toContain('locale=zh')
    await page.screenshot({ path: `test-results/backend-batch/hiy92-${outcome}-${ui}.png`, fullPage: true })
  })
}

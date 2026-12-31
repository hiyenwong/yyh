import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

for (const ui of ['en', 'zh']) for (const mode of ['offline-read', 'refused', 'lost-write', 'other-edit', 'timeout', 'success']) {
  test(`HIY-79 biography restore ${mode} in ${ui}`, async ({ cms, page, baseURL, playwright }) => {
    const id = await cms.publish('biographyEvents', { title: `Published event ${Date.now()}`, dateValue: '1989', datePrecision: 'year' }, '公开事件')
    await cms.update(`/api/biographyEvents/${id}?locale=zh&draft=true`, { title: '事件草稿' })
    expect((await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })).ok()).toBeTruthy()
    await page.context().addCookies([{ name: 'payload-lng', value: ui, url: baseURL! }])
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(`/admin/collections/biographyEvents/${id}?locale=zh`)
    await page.waitForLoadState('networkidle')
    await page.locator('#field-title').fill('未保存输入')
    await page.waitForLoadState('networkidle')
    const trigger = page.locator('#action-revert-to-published')
    await trigger.click()
    const dialog = page.locator(`[id="biography-restore-${id}"]`)
    const confirm = page.locator(`[id="biography-restore-${id}-confirm"]`)
    await expect(confirm).toBeFocused()
    let writes = 0
    const pattern = `**/api/biographyEvents/${id}?**`
    if (mode !== 'success') await page.route(pattern, async route => {
      const write = route.request().method() === 'PATCH'
      if (write) writes++
      if (mode === 'offline-read' && !write) return route.abort('internetdisconnected')
      if (mode === 'refused' && write) return route.fulfill({ status: 403, json: { errors: [{ message: 'Forbidden' }] } })
      if ((mode === 'lost-write' || mode === 'other-edit') && write) {
        await route.fetch()
        if (mode === 'other-edit') {
          const holder = await playwright.request.newContext({ baseURL })
          try {
            expect((await holder.post('/api/users/login', { data: { email: 'admin@example.test', password: process.env.E2E_ADMIN_PASSWORD } })).ok()).toBeTruthy()
            const saved = await holder.patch(`/api/biographyEvents/${id}?locale=zh&draft=true&overrideLock=true`, { headers: cms.headers, data: { title: 'Other editor' } })
            expect(saved.ok(), await saved.text()).toBeTruthy()
          } finally { await holder.dispose() }
        }
        return route.abort('connectionreset')
      }
      if (mode === 'timeout' && write) { await new Promise(resolve => setTimeout(resolve, 16_000)); return route.abort().catch(() => {}) }
      await route.continue()
    })
    await confirm.click()
    if (mode === 'success') {
      await expect(dialog).toBeHidden()
      await expect(page.locator('#field-title')).toHaveValue('公开事件')
      return
    }
    const unknown = mode === 'lost-write' || mode === 'other-edit' || mode === 'timeout'
    await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 20_000 })
    await expect(dialog).toContainText(unknown ? (ui === 'zh' ? '无法确认还原结果' : 'Restore result unconfirmed') : (ui === 'zh' ? '还原失败' : 'Restore failed'))
    if (mode === 'refused') await expect(dialog).toContainText(ui === 'zh' ? '没有还原此记录的权限' : 'do not have permission')
    await expect(page.locator('#field-title')).toHaveValue('未保存输入')
    expect(writes).toBe(mode === 'offline-read' ? 0 : 1)
    const retry = dialog.getByRole('button', { name: ui === 'zh' ? '重试' : 'Retry', exact: true })
    await expect(retry).toHaveCount(unknown ? 0 : 1)
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
    await page.screenshot({ path: `test-results/backend-batch/hiy79-${mode}-${ui}.png`, fullPage: true })
    if (!unknown) {
      await page.unroute(pattern)
      await retry.click()
      await expect(dialog).toBeHidden()
      await expect(page.locator('#field-title')).toHaveValue('公开事件')
    } else {
      await dialog.getByRole('button', { name: ui === 'zh' ? '关闭' : 'Close', exact: true }).click()
      await expect(dialog).toBeHidden()
      const stale = page.locator('#document-stale-data[open]')
      if (await stale.isVisible()) {
        await expect(stale.getByRole('button')).toBeFocused()
        await page.keyboard.press('Tab')
        expect(await stale.evaluate(el => el.contains(document.activeElement))).toBeTruthy()
      } else await expect(trigger).toBeFocused()
      await expect(page.locator('#field-title')).toHaveValue('未保存输入')
      const draft = await (await cms.request.get(`/api/biographyEvents/${id}?locale=zh&draft=true`)).json()
      expect(draft.title).toBe(mode === 'other-edit' ? 'Other editor' : mode === 'lost-write' ? '公开事件' : '事件草稿')
    }
  })
}

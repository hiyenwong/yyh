import { expect } from '@playwright/test'
import { test } from './archive-fixtures'

for (const ui of ['en', 'zh']) test(`HIY-79 explicit server lock uses ${ui} wording`, async ({ cms, page, playwright, baseURL }) => {
  const id = await cms.create('quotes', { text: 'Lock test' }, '?locale=zh&draft=true')
  expect((await page.request.post('/api/users/login', { data: { email: 'editor@example.test', password: process.env.E2E_EDITOR_PASSWORD } })).ok()).toBeTruthy()
  await page.context().addCookies([{ name: 'payload-lng', value: ui, url: baseURL! }])
  const holder = await playwright.request.newContext({ baseURL })
  try {
    const login = await holder.post('/api/users/login', { data: { email: 'admin@example.test', password: process.env.E2E_ADMIN_PASSWORD } })
    expect(login.ok()).toBeTruthy()
    const user = (await login.json()).user
    const lock = await holder.post('/api/payload-locked-documents', { headers: cms.headers, data: { document: { relationTo: 'quotes', value: id }, user: { relationTo: 'users', value: user.id } } })
    expect(lock.status(), await lock.text()).toBe(201)
    const response = await page.request.patch(`/api/quotes/${id}?locale=zh&draft=true`, { headers: { ...cms.headers, 'Accept-Language': ui }, data: { text: 'Must not save' } })
    expect(response.status()).toBe(423)
    const body = await response.json()
    expect(body.errors[0].message).toBe(ui === 'zh'
      ? '文档已锁定。其他用户正在编辑此记录，暂时无法保存。请稍后重试。'
      : 'Document locked. Another user is editing this record. You cannot save changes right now. Try again later.')
    const draft = await (await cms.request.get(`/api/quotes/${id}?locale=zh&draft=true`)).json()
    expect(draft.text).toBe('Lock test')
  } finally { await holder.dispose() }
})

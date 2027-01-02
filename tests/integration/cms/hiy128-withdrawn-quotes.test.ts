import { afterAll, beforeAll, expect, it } from 'vitest'
import { createLocalReq, type Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import type { User } from '../../../src/payload-types'

let cms: Payload
let admin: User
let aboutOnlyEditor: User

beforeAll(async () => {
  cms = await getPayloadClient()
  await cms.db.migrate()
  const user = async (email: string, data: Record<string, unknown>) =>
    await cms.create({ collection: 'users', data: { email, password: 'test-local-password', ...data } as never }) as unknown as User
  admin = await user('hiy128-admin@example.test', { role: 'admin' })
  aboutOnlyEditor = await user('hiy128-about@example.test', { role: 'editor', assignedCollections: ['aboutPage'] })
})
afterAll(async () => { await cms?.destroy() })

const publishedQuote = async (en: string, zh: string) => {
  const { id } = await cms.create({ collection: 'quotes', locale: 'en', draft: true, data: { text: en } })
  await cms.update({ collection: 'quotes', id, locale: 'zh', data: { text: zh, _status: 'published' } })
  return id
}
const withdraw = (id: number) => cms.update({ collection: 'quotes', id, data: { _status: 'draft' } })

// A save through the access rules, as the admin screen sends it, with the interface language of the account.
async function saveAbout(data: Record<string, unknown>, ui: 'en' | 'zh', user: User = admin) {
  const req = await createLocalReq({ user: user as never }, cms)
  req.i18n = { ...req.i18n, language: ui }
  try {
    await cms.updateGlobal({ slug: 'aboutPage', locale: 'zh', data: data as never, overrideAccess: false, req })
    return { status: 200, errors: [] as { path: string; message: string }[] }
  } catch (error) {
    const { status, data: detail } = error as { status: number; data: { errors: { path: string; message: string }[] } }
    return { status, errors: detail.errors }
  }
}

it('refuses the save with 400 and names the withdrawn quote in the interface language', async () => {
  const id = await publishedQuote('A sorrowful soul’s longing for beauty, this is my painting.', '一个忧伤的灵魂对美的向往，这就是我的绘画，也是我全部的生活与回忆。')
  expect((await saveAbout({ quotes: [id] }, 'zh')).status).toBe(200)
  await withdraw(id)

  const zh = await saveAbout({ title: '新标题' }, 'zh')
  expect(zh.status).toBe(400)
  expect(zh.errors).toEqual([expect.objectContaining({ path: 'quotes', message:
    `金句「一个忧伤的灵魂对美的向往，这就是我的绘画，也是我全部的生活…」（quotes #${id}）已被撤回，仍被本页引用。请先在下方「语录」字段移除该条，或到「语录」集合重新发布它。` })])

  const en = await saveAbout({ quotes: [id] }, 'en')
  expect(en.status).toBe(400)
  expect(en.errors[0]?.message).toBe(
    `Quote “A sorrowful soul’s longing fo…” (quotes #${id}) is unpublished but still referenced on this page. Remove it from the Quotes field below, or republish it in the Quotes collection.`)
})

it('lists every withdrawn quote in the selected order and leaves published ones out', async () => {
  const first = await publishedQuote('First', '第一句')
  const kept = await publishedQuote('Kept', '保留句')
  const second = await publishedQuote('Second', '第二句')
  expect((await saveAbout({ quotes: [second, kept, first] }, 'zh')).status).toBe(200)
  await withdraw(first)
  await withdraw(second)

  const refused = await saveAbout({ quotes: [second, kept, first] }, 'zh')
  expect(refused.status).toBe(400)
  expect(refused.errors[0]?.message.split('\n')).toEqual([
    '以下金句已被撤回，仍被本页引用：',
    `「第二句」（quotes #${second}）`,
    `「第一句」（quotes #${first}）`,
    '请先在下方「语录」字段移除这些条目，或到「语录」集合重新发布它们。',
  ])
})

it('saves again once the quote is republished or removed, and keeps the data meanwhile', async () => {
  const id = await publishedQuote('Comes back', '会回来')
  await saveAbout({ quotes: [id] }, 'en')
  await withdraw(id)
  expect((await saveAbout({ quotes: [id] }, 'en')).status).toBe(400)
  expect((await cms.findGlobal({ slug: 'aboutPage', depth: 0 })).quotes).toEqual([id])

  await cms.update({ collection: 'quotes', id, locale: 'en', data: { _status: 'published' } })
  expect((await saveAbout({ quotes: [id] }, 'en')).status).toBe(200)
  await withdraw(id)
  expect((await saveAbout({ quotes: [] }, 'en')).status).toBe(200)
})

it('does not show unpublished text to an editor who does not manage quotes', async () => {
  const id = await publishedQuote('Private after withdrawal', '撤回后不公开')
  await saveAbout({ quotes: [id] }, 'en')
  await withdraw(id)

  const refused = await saveAbout({ quotes: [id] }, 'en', aboutOnlyEditor)
  expect(refused.status).toBe(400)
  expect(refused.errors[0]?.message).toContain(`Quote quotes #${id} is unpublished`)
  expect(refused.errors[0]?.message).not.toContain('Private after withdrawal')
  await saveAbout({ quotes: [] }, 'en')
})

it('still refuses a selection that names no record at all', async () => {
  const refused = await saveAbout({ quotes: [987654] }, 'en')
  expect(refused.status).toBe(400)
  expect(refused.errors[0]?.path).toBe('quotes')
})

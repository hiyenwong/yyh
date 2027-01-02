import { expect, type Page } from '@playwright/test'
import { test, textBody } from './archive-fixtures'
import { roleUserId, signInPageWithMfaSession } from './mfa-helpers'
import { previewScope, signPreview } from '../../../src/lib/content/preview'

// HIY-65（后台反馈 A20–A24）：生平事件后台列表只有年份、类型、中英两列正文、状态；表单日期 → 类型 → 正文，
// 没有标题（类型选择取而代之）、没有摘要（并入正文）、没有图片与排序字段；存量记录一律 biography；
// 前台年表只显示年份和正文。
const statusBar = (page: Page) => page.getByRole('group', { name: /Language status|语言状态/ })
const headers = (page: Page) => page.locator('table thead th')

async function signIn(page: Page, baseURL?: string) {
  await signInPageWithMfaSession(page, 'editor', baseURL)
}

test('A20: the list shows year, type, both bodies, and status — no title, image, or sort order', async ({ cms, page, baseURL }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(10_000)
  const id = await cms.publish('biographyEvents', { title: 'A20 Needle Title', dateValue: '2061-03', datePrecision: 'month', body: textBody('A20 English body.') }, 'A20 事件', { body: textBody('A20 中文正文。') })
  await signIn(page, baseURL)
  await page.goto('/admin/collections/biographyEvents')
  await expect(headers(page).first()).toBeVisible()
  const found = (await headers(page).allInnerTexts()).map((text) => text.trim().replace(/^_status$/, 'Status')).filter(Boolean)
  expect(found.slice(0, 5)).toEqual(['Year', 'Type', 'Body — Chinese', 'Body — English', 'Status'])
  for (const gone of ['Title', 'Image', 'Sort Order']) expect(found).not.toContain(gone)
  const row = page.locator('table tbody tr', { hasText: 'A20 中文正文。' })
  await expect(row).toContainText('2061')
  // 画板 06：中英正文各一列，英文界面也一样。
  await expect(row.locator('[data-biography-body=zh]')).toHaveText('A20 中文正文。')
  await expect(row.locator('[data-biography-body=en]')).toHaveText('A20 English body.')
  // 存量与新记录一律 biography（总监定案）。
  await expect(row).toContainText('Biography')

  // 类型可选 brief：API 建一条 brief，列表显示 Brief。
  const brief = await cms.create('biographyEvents', { title: 'A20 Brief', dateValue: '1990', datePrecision: 'year', type: 'brief', body: textBody('Brief body.') }, '?draft=true&locale=en')
  await cms.update(`/api/biographyEvents/${brief}?draft=true&locale=zh`, { body: textBody('简要正文。') })
  await page.reload()
  await expect(page.locator('table tbody tr', { hasText: '简要正文。' })).toContainText('Brief')
  await expect(page.locator('table tbody tr', { hasText: 'A20 中文正文。' })).toContainText('Biography')

  // 搜索按正文（中英文）和年份查找，不查退役的标题。带 ?search= 整页加载，验的是服务端查询；
  // 不在输入框里连续键入：dev 服务慢时客户端刷新偶尔超过断言时限，表格仍是上一次结果。
  await expect(page.locator('input#search-filter-input')).toHaveAttribute('placeholder', /Body/)
  const rows = page.locator('table tbody tr')
  const searchFor = (term: string) => page.goto(`/admin/collections/biographyEvents?search=${encodeURIComponent(term)}`)
  for (const term of ['A20 中文正文', 'A20 English body', '2061']) {
    await searchFor(term)
    await expect(rows, term).toHaveText([/A20 中文正文。/])
  }
  await searchFor('A20 Needle Title')
  await expect(page.getByRole('heading', { name: /Biography Events/ })).toBeVisible()
  await expect(rows).toHaveCount(0)
  await searchFor('')
  await expect(page.locator('table tbody tr', { hasText: '简要正文。' })).toBeVisible()

  // A20 标题列没了，点正文单元格里的行链接进编辑页。
  await page.locator('table tbody tr', { hasText: 'A20 中文正文。' }).getByRole('link', { name: 'A20 中文正文。' }).first().click()
  await expect(page).toHaveURL(new RegExp(`/admin/collections/biographyEvents/${id}`))
})

test('A21 A22 A23: the form is date, then type, then body — no title, summary, image, or sort order', async ({ cms, page, baseURL }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(10_000)
  const id = await cms.create('biographyEvents', { title: 'A21 标题', summary: 'A22 摘要', dateValue: '1989', datePrecision: 'year', body: textBody('A22 body.') }, '?draft=true&locale=zh')
  await signIn(page, baseURL)
  await page.goto(`/admin/collections/biographyEvents/${id}?locale=zh`)

  // 表单只有日期组、类型、正文；标题与摘要保留在库里但不再显示（NoField，零 admin.hidden）。
  await expect(page.locator('#field-dateValue')).toBeVisible()
  await expect(page.locator('#field-type')).toContainText('Biography')
  await expect(page.locator('.language-pair--of-body')).toBeVisible()
  await expect(page.locator('#field-title')).toHaveCount(0)
  await expect(page.locator('#field-summary')).toHaveCount(0)
  await expect(page.locator('.language-pair--of-title')).toHaveCount(0)
  await expect(page.locator('.language-pair--of-summary')).toHaveCount(0)
  // A24：没有图片与排序字段。
  await expect(page.locator('#field-image, .field-type.upload')).toHaveCount(0)
  await expect(page.locator('#field-sortOrder')).toHaveCount(0)

  // A23：日期组在最上，类型排第 2，正文排第 3。
  const orderOf = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y
  const dateTop = await orderOf('#field-dateValue')
  const typeTop = await orderOf('#field-type')
  const bodyTop = await orderOf('.language-pair--of-body')
  expect(dateTop).toBeLessThan(typeTop)
  expect(typeTop).toBeLessThan(bodyTop)

  // A22：正文工具栏常显（fixed toolbar）且没有插图入口。
  const toolbar = page.locator('.language-pair--of-body .fixed-toolbar')
  await expect(toolbar.first()).toBeVisible()
  const toolbarButtons = toolbar.first().locator('button')
  for (let index = 0; index < await toolbarButtons.count(); index++) {
    const label = `${await toolbarButtons.nth(index).getAttribute('aria-label')} ${await toolbarButtons.nth(index).getAttribute('title')} ${await toolbarButtons.nth(index).innerText()}`
    expect(label).not.toMatch(/upload|insert image|relationship/i)
  }

  // 存储值原样保留：改动日期后保存草稿，标题与摘要不动。
  await page.locator('#field-dateValue').fill('1990')
  const button = page.getByRole('button', { name: 'Save Draft', exact: true })
  await expect(button).toBeEnabled()
  await button.click()
  await expect.poll(async () => (await cms.request.get(`/api/biographyEvents/${id}?draft=true&locale=zh`)).json())
    .toMatchObject({ title: 'A21 标题', summary: 'A22 摘要', type: 'biography' })
})

test('publishing names the body, not a title, and the timeline shows year and body only', async ({ cms, page, request, baseURL }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(10_000)
  await page.context().addCookies([{ name: 'payload-lng', value: 'zh', url: String(baseURL) }])
  // 门径：只有日期没有正文，状态栏点名「正文」，发布对话框里中文不可选。
  const gate = await cms.create('biographyEvents', { title: 'A22 门径', dateValue: '2081', datePrecision: 'year' }, '?draft=true&locale=zh')
  await signIn(page, baseURL)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`/admin/collections/biographyEvents/${gate}?locale=zh`)
  await expect(statusBar(page).getByRole('button', { name: /正文|Body/ }).first()).toBeVisible()
  await expect(statusBar(page).getByRole('button', { name: /标题|Title/ })).toHaveCount(0)
  await page.locator('#action-save').click()
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: /^中文/ })).toBeDisabled()
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()

  // 补上正文后两种语言发布；前台年表只显示年份和正文（总监定案）。
  const id = await cms.create('biographyEvents', { title: 'A24  needle-title', dateValue: '1993', datePrecision: 'year', body: textBody('Timeline body needle.') }, '?draft=true&locale=en')
  await cms.update(`/api/biographyEvents/${id}?draft=true&locale=zh`, { title: '年表事件标题', body: textBody('年表正文针。') })
  await cms.update(`/api/biographyEvents/${id}?locale=en&publishAllLocales=true`, { _status: 'published' })
  const timeline = await request.get('/api/timeline?locale=zh&types=biography&from=1993&to=1993')
  expect(timeline.status()).toBe(200)
  expect(await timeline.json()).toMatchObject([{ year: 1993, entries: [{ type: 'biography' }] }])
  const en = await request.get('/en/timeline?types=biography&brief=off')
  expect(en.status()).toBe(200)
  await page.goto('/en/timeline?types=biography&brief=off')
  const entry = page.locator('[data-timeline-entry=biography]', { hasText: 'Timeline body needle.' })
  await expect(entry).toBeVisible()
  await expect(entry.locator('h4')).toHaveCount(0)
  await expect(entry).not.toContainText('A24  needle-title')
})

test('the draft preview of an event shows the body only — no retired title, summary, or image', async ({ cms, page, baseURL }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(10_000)
  const image = await cms.upload('a24-preview.webp', 'A24 preview image')
  const id = await cms.create('biographyEvents', { title: 'Preview Retired Title', summary: 'Preview retired summary', dateValue: '1991', datePrecision: 'year', image, body: textBody('Preview body only.') }, '?draft=true&locale=en')
  // 新事件没有标题：预览页不能是一个空的大标题。
  const untitled = await cms.create('biographyEvents', { dateValue: '1992', datePrecision: 'year', body: textBody('Untitled preview body.') }, '?draft=true&locale=en')
  await signIn(page, baseURL)
  const secret = process.env.PREVIEW_SECRET ?? ''
  const preview = (event: number) => `/en/preview/biographyEvents/${event}?token=${signPreview(secret, previewScope('en', 'biographyEvents', event, roleUserId('editor')))}`
  for (const [event, text] of [[id, 'Preview body only.'], [untitled, 'Untitled preview body.']] as const) {
    expect((await page.goto(preview(event)))?.status()).toBe(200)
    const article = page.locator('main article')
    await expect(article).toContainText(text)
    await expect(article.getByRole('heading')).toHaveCount(0)
    await expect(article.locator('img')).toHaveCount(0)
    await expect(article.getByText(text)).toHaveCount(1)
    await expect(article).not.toContainText(/Preview Retired Title|Preview retired summary/)
  }
})

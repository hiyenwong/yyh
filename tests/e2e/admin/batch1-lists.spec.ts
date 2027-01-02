import { expect, type Page } from '@playwright/test'
import { test } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

async function signIn(page: Page) {
  await signInPageWithMfaSession(page, 'editor')
}

const headers = (page: Page) => page.locator('table thead th')
const row = (page: Page, title: string) => page.locator('table tbody tr', { hasText: title })

test('lists show the columns the editors asked for', async ({ cms, page }) => {
  test.setTimeout(120_000)
  const image = await cms.upload('batch1-lists.webp', 'Batch one plate')
  await cms.update(`/api/media/${image}?locale=en`, { caption: 'B1 Media Caption' })
  await cms.update(`/api/media/${image}?locale=zh`, { caption: 'B1 媒体说明' })
  await cms.publish('artworks', { title: 'B1 Column Work', dateValue: '2062', datePrecision: 'year', height: 25, width: 40, depth: 2, images: [image] }, 'B1 栏目作品')
  await cms.publish('exhibitions', { title: 'B1 Past Show', startDate: '2020-01-01T00:00:00.000Z', endDate: '2020-02-01T00:00:00.000Z', venue: 'Past Hall', poster: image }, 'B1 过去', { venue: '过去厅' })
  await cms.publish('exhibitions', { title: 'B1 Running Show', startDate: '2020-01-01T00:00:00.000Z', endDate: '2099-01-01T00:00:00.000Z', venue: 'Running Hall', poster: image }, 'B1 进行', { venue: '进行厅' })
  await cms.publish('exhibitions', { title: 'B1 Coming Show', startDate: '2098-01-01T00:00:00.000Z', endDate: '2099-01-01T00:00:00.000Z', venue: 'Coming Hall', poster: image }, 'B1 将来', { venue: '将来厅' })
  await cms.create('exhibitions', { title: 'B1 Draft Show', startDate: '2020-01-01T00:00:00.000Z', endDate: '2099-01-01T00:00:00.000Z' }, '?draft=true&locale=en')
  await cms.publish('articles', { title: 'B1 Essay', type: 'news', author: 'B1 Writer', source: 'B1 Journal', publishedAt: '2004-01-01T00:00:00.000Z' }, 'B1 文章', { author: 'B1 作者', source: 'B1 期刊' })
  await cms.publish('publications', { title: 'B1 Book', publisher: 'B1 Press', authors: 'B1 Team', isbn: '9781234567897', publishedAt: '2010-01-01T00:00:00.000Z', cover: image }, 'B1 书', { publisher: 'B1 出版社', authors: 'B1 团队' })
  await cms.publish('biographyEvents', { title: 'B1 Event', dateValue: '1989-01', datePrecision: 'month' }, 'B1 事件')
  await signIn(page)

  const expectColumns = async (collection: string, names: string[]) => {
    await page.goto(`/admin/collections/${collection}`)
    await expect(headers(page).first()).toBeVisible()
    // Payload names the column of the publication status after its field when it has no label.
    const found = (await headers(page).allInnerTexts()).map((text) => text.trim().replace(/^_status$/, 'Status')).filter(Boolean)
      // The side-by-side form of the languages lists a text column once for each language.
      .filter((text) => !text.endsWith(' — English')).map((text) => text.replace(/ — Chinese$/, ''))
    expect(found.slice(0, names.length), collection).toEqual(names)
    expect(found, collection).not.toContain('Display Order')
  }

  await expectColumns('artworks', ['Images', 'Title', 'Year', 'Genre', 'Medium', 'Dimensions', 'Size Bucket', 'Status'])
  await expect(row(page, 'B1 Column Work')).toContainText('25 × 40 × 2 cm')
  await expect(row(page, 'B1 Column Work')).toContainText('2062')
  await expect(row(page, 'B1 Column Work').locator('img').first()).toBeVisible()

  await expectColumns('exhibitions', ['Poster', 'Title', 'Venue', 'Period', 'Status'])
  await expect(row(page, 'B1 Past Show')).toContainText('过去厅')
  await expect(row(page, 'B1 Past Show')).toContainText('2020-01-01 – 2020-02-01')
  await expect(row(page, 'B1 Past Show')).toContainText('Ended')
  await expect(row(page, 'B1 Running Show')).toContainText('Now on')
  await expect(row(page, 'B1 Coming Show')).toContainText('Upcoming')
  await expect(row(page, 'B1 Draft Show')).toContainText('Now on')

  await expectColumns('articles', ['Title', 'Type', 'Author', 'Source', 'Published At', 'Status'])
  await expect(row(page, 'B1 Essay')).toContainText('B1 期刊')
  await expectColumns('publications', ['Cover', 'Title', 'Publisher', 'Authors', 'Published At', 'ISBN', 'Status'])
  await expect(row(page, 'B1 Book')).toContainText('9781234567897')
  // A20 (HIY-65)：年份、类型、正文（中英两列，上面的比较只看中文列）、状态；没有标题、图片、排序列。
  await expectColumns('biographyEvents', ['Year', 'Type', 'Body', 'Status'])
  const eventRow = page.locator('table tbody tr', { hasText: '1989' })
  await expect(eventRow).toContainText('1989')
  await expect(eventRow).toContainText('Biography')
  const biographyHeaders = (await headers(page).allInnerTexts()).map((text) => text.trim()).filter(Boolean)
  for (const gone of ['Title', 'Image', 'Sort Order']) expect(biographyHeaders).not.toContain(gone)

  await expectColumns('media', ['Thumbnail', 'Caption', 'Used in'])
  await expect(row(page, 'batch1-lists').locator('img').first()).toBeVisible()
  await expect(row(page, 'batch1-lists')).toContainText('B1 Media Caption')
  await expect(row(page, 'batch1-lists')).toContainText('Artworks')

  // The same lists in Chinese.
  await page.goto('/admin/collections/exhibitions')
  await page.getByRole('combobox', { name: 'Interface language' }).selectOption('zh')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh')
  await expect(row(page, 'B1 Past Show')).toContainText('已结束')
  await expect(page.getByRole('columnheader', { name: '状态', exact: true })).toBeVisible()
  await expect(row(page, 'B1 Running Show')).toContainText('展出中')
  await expect(row(page, 'B1 Coming Show')).toContainText('即将展出')
  await expect(row(page, 'B1 Draft Show')).toContainText('展出中')

  await page.goto('/admin/collections/media')
  await expect(headers(page).first()).toBeVisible()
  const zhMediaHeaders = (await headers(page).allInnerTexts()).map((text) => text.trim()).filter(Boolean)
  expect(zhMediaHeaders.slice(0, 3)).toEqual(['缩略图', '图片说明', '已关联板块'])
  await expect(row(page, 'batch1-lists')).toContainText('B1 媒体说明')
  await expect(row(page, 'batch1-lists')).toContainText('作品')
})

test('forms no longer ask for what was hidden, and keep what is stored', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('batch1-forms.webp', 'Batch one forms')
  const work = await cms.create('artworks', { title: 'B1 Hidden Order', displayOrder: 7, images: [image] }, '?draft=true&locale=en')
  const event = await cms.create('biographyEvents', { title: 'B1 Hidden Fields', summary: 'B1 stored summary', dateValue: '1990', datePrecision: 'year', image, sortOrder: 3 }, '?draft=true&locale=en')
  await signIn(page)

  await page.goto(`/admin/collections/artworks/${work}`)
  await expect(page.getByRole('textbox', { name: /^Title/ }).first()).toBeVisible()
  await expect(page.getByText('Display Order')).toHaveCount(0)
  // The title was created in English, which has its own field beside the Chinese one.
  await page.getByRole('textbox', { name: /^Title — English/ }).fill('B1 Hidden Order edited')
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
  await expect.poll(async () => (await cms.request.get(`/api/artworks/${work}?draft=true&locale=en`)).json())
    .toMatchObject({ title: 'B1 Hidden Order edited', displayOrder: 7 })

  // HIY-65：生平表单只有日期、类型、正文（A21–A24）；标题、摘要、图片与排序退役，数据保留在库里。
  await page.goto(`/admin/collections/biographyEvents/${event}`)
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveCount(0)
  await expect(page.getByText('Sort Order')).toHaveCount(0)
  await expect(page.getByText('Summary', { exact: true })).toHaveCount(0)
  await expect(page.locator('#field-image, .field-type.upload')).toHaveCount(0)
  await expect(page.locator('#field-type')).toContainText('Biography')
  await expect(page.locator('#field-dateValue')).toBeVisible()
  await expect(page.locator('.language-pair--of-body')).toBeVisible()
  // 先改动一个字段，Save Draft 在未修改的表单上是禁用的（HIY-81 组件口径）。
  await page.locator('#field-dateValue').fill('1991')
  const saveButton = page.getByRole('button', { name: 'Save Draft', exact: true })
  await expect(saveButton).toBeEnabled()
  await saveButton.click()
  await expect.poll(async () => (await cms.request.get(`/api/biographyEvents/${event}?draft=true&locale=en`)).json())
    .toMatchObject({ title: 'B1 Hidden Fields', summary: 'B1 stored summary', year: 1991, sortOrder: 3, image: { id: image } })

  await page.goto('/admin/collections/exhibitions/create')
  await expect(page.getByText('Exhibition View')).toBeVisible()
  await expect(page.getByText(/^Gallery$/)).toHaveCount(0)
  await page.goto('/admin/collections/publications/create')
  // A19 (HIY-64): the old flat gallery field is retired via NoField — nothing of it shows in the form.
  await expect(page.getByText('Gallery', { exact: true })).toHaveCount(0)
  // Its replacement: the six fixed-subheading image fields in board order.
  for (const label of ['Cover', 'Unfold', 'Contents', 'Inside pages', 'Publication Information', 'Back Cover']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  }
})

test('credit and copyright are optional when uploading an image', async ({ cms, page }) => {
  const bare = await cms.request.post('/api/media', {
    headers: cms.headers,
    multipart: {
      file: { name: 'bare.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64') },
      _payload: JSON.stringify({ alt: 'No rights recorded' }),
    },
  })
  expect(bare.status(), await bare.text()).toBe(201)
  await signIn(page)
  await page.goto('/admin/collections/media/create')
  await expect(page.getByRole('textbox', { name: /^Credit/ })).toBeVisible()
  await expect(page.getByRole('textbox', { name: /^Credit\s*\*/ })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: /^Copyright\s*\*/ })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: /^Alternative Text/ }).first()).toBeVisible()
})

test('usedIn lists artworks whose draft body embeds media via relationship or link nodes', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const rel = await cms.upload('batch1-usedin-rel.webp', 'UsedIn relationship node')
  const link = await cms.upload('batch1-usedin-link.webp', 'UsedIn link node')
  const auto = await cms.upload('batch1-usedin-auto.webp', 'UsedIn autolink node')
  await cms.create('artworks', {
    title: 'B1 UsedIn Node Work',
    images: [rel],
    body: {
      root: {
        type: 'root', direction: null, format: '', indent: 0, version: 1,
        children: [
          { type: 'relationship', version: 2, relationTo: 'media', value: rel },
          {
            type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
            children: [{
              type: 'link', version: 3, direction: null, format: '', indent: 0,
              fields: { linkType: 'internal', doc: { relationTo: 'media', value: link } },
              children: [{ type: 'text', version: 1, text: 'Plate link', detail: 0, format: 0, mode: 'normal', style: '' }],
            }],
          },
          {
            type: 'autolink', version: 1, fields: { linkType: 'internal', doc: { relationTo: 'media', value: auto } },
            children: [{ type: 'text', version: 1, text: 'https://example.test/file', detail: 0, format: 0, mode: 'normal', style: '' }],
          },
        ],
      },
    },
  }, '?draft=true&locale=en')
  await signIn(page)

  await page.goto('/admin/collections/media')
  await expect(headers(page).first()).toBeVisible()
  await expect(row(page, 'batch1-usedin-rel')).toContainText('Artworks')
  await expect(row(page, 'batch1-usedin-link')).toContainText('Artworks')
  await expect(row(page, 'batch1-usedin-auto')).toContainText('Artworks')
})

test('works of one date follow their titles, in the list and in the viewer', async ({ cms, page }) => {
  test.setTimeout(90_000)
  const image = await cms.upload('batch1-order.webp', 'Batch one order')
  // The stored display order says the opposite of the titles.
  for (const [title, zh, order] of [['Mango', '芒果', 0], ['Apple', '苹果', 9], ['Cherry', '樱桃', 5]] as const) {
    await cms.publish('artworks', { title: `B1 ${title}`, displayOrder: order, dateValue: '2063', datePrecision: 'year', images: [image] }, `B1 ${zh}`)
  }
  await page.goto('/en/works?from=2063&to=2063')
  const links = page.locator('[data-archive-page=works]').getByRole('link', { name: /B1 (Apple|Cherry|Mango)/ })
  await expect(links).toHaveCount(3)
  expect(await links.allInnerTexts().then((texts) => texts.map((text) => text.match(/B1 \w+/)?.[0]))).toEqual(['B1 Apple', 'B1 Cherry', 'B1 Mango'])

  await links.first().click()
  await expect(page.getByRole('heading', { name: 'B1 Apple' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Previous work' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Next work' }).click()
  await expect(page.getByRole('heading', { name: 'B1 Cherry' })).toBeVisible()
  await page.getByRole('link', { name: 'Next work' }).click()
  await expect(page.getByRole('heading', { name: 'B1 Mango' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Next work' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Previous work' }).click()
  await expect(page.getByRole('heading', { name: 'B1 Cherry' })).toBeVisible()
})

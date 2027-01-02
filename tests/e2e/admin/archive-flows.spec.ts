import { expect } from '@playwright/test'
import { plainTextBody } from '../../../scripts/lib/import-local-design'
import { test } from './archive-fixtures'
import { signInPageWithMfaSession } from './mfa-helpers'

test('publishes exhibition, article, publication and biography records from the CMS', async ({ cms, page, request }) => {
  const image = await cms.upload('editorial-flow.webp', 'Editorial plate')
  const work = await cms.publish('artworks', { title: 'Associated plate', images: [image] }, '关联作品')
  const startDate = '2072-02-02'
  await cms.publish('exhibitions', {
    title: 'Editorial Survey', startDate, venue: 'Archive Gallery',
    poster: image, gallery: [image], body: plainTextBody(['The exhibition description.']), artworks: [work],
  }, '档案展览')
  await cms.publish('publications', {
    title: 'Editorial Catalogue', publishedAt: startDate, publisher: 'Archive Press', authors: 'Lin Editorial',
    isbn: '978-1-23456-788-0', contentsText: 'Plates and documents',
    cover: image, gallery: [image], backCover: image,
  }, '档案图录')
  await cms.publish('biographyEvents', {
    title: 'Editorial chronology', dateValue: '2072', datePrecision: 'year',
    body: plainTextBody(['A dated chronology record.']),
  }, '档案生平')
  await cms.publish('articles', {
    title: 'Editorial Essay', publishedAt: startDate, type: 'literature',
    author: 'Lin Editorial', source: 'Test journal', summary: 'Essay excerpt.',
    body: plainTextBody(['Opening paragraph.', 'The full essay conclusion.']),
  }, '档案文章')
  await cms.publish('articles', {
    title: 'Editorial Bulletin', publishedAt: startDate, type: 'news',
  }, '档案新闻')

  await page.goto('/en/exhibitions/editorial-survey')
  await expect(page.getByText(/Archive Gallery/)).toBeVisible()
  await expect(page.getByText('The exhibition description.')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Editorial plate' }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: /Associated plate/ })).toHaveAttribute('href', '/en/works/associated-plate')
  await page.goto('/en/articles/editorial-essay')
  await expect(page.getByText(/Lin Editorial.*Test journal/s)).toBeVisible()
  await expect(page.getByText('The full essay conclusion.')).toBeVisible()
  await page.goto('/en/publications/editorial-catalogue')
  await expect(page.getByText(/Archive Press.*9781234567880/s)).toBeVisible()
  await expect(page.getByText('Plates and documents')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Editorial plate' }).first()).toBeVisible()
  await page.getByRole('link', { name: 'Close and return to timeline' }).click()
  await expect(page).toHaveURL(/\/en\/timeline\?types=publication$/)

  await page.goto('/en/timeline?from=2072&to=2072&types=biography,artwork,exhibition,article,publication')
  // 总监定案（HIY-65）：年表生平条目只显示年份和正文，标题不再出现。
  await expect(page.getByRole('heading', { name: 'Editorial chronology' })).toHaveCount(0)
  await expect(page.locator('[data-timeline-entry=biography]')).toContainText('A dated chronology record.')
  await expect(page.getByRole('link', { name: /Editorial Survey/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Editorial Catalogue/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Editorial Essay/ })).toBeVisible()
  await page.getByRole('link', { name: 'NEWS', exact: true }).click()
  await expect(page).toHaveURL(/articleKind=news/)
  await expect(page.getByRole('link', { name: /Editorial Bulletin/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Editorial Essay/ })).toHaveCount(0)

  const search = await request.get('/api/search?locale=zh&q=%E6%A1%A3%E6%A1%88')
  expect(search.ok()).toBeTruthy()
  expect((await search.json()).docs).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: '档案展览', href: '/zh/exhibitions/editorial-survey' }),
    expect.objectContaining({ title: '档案文章', href: '/zh/articles/editorial-essay' }),
    expect.objectContaining({ title: '档案图录', href: '/zh/publications/editorial-catalogue' }),
  ]))
  const sitemap = await (await request.get('/sitemap.xml')).text()
  for (const path of ['/en/exhibitions/editorial-survey', '/zh/articles/editorial-essay', '/en/publications/editorial-catalogue']) {
    expect(sitemap).toContain(path)
  }
})

test('applies CMS site settings, About content and featured relationships to public pages', async ({ cms, page, request, baseURL }) => {
  const poster = await cms.upload('featured-archive-poster.webp', 'Featured archive poster')
  const work = await cms.publish('artworks', { title: 'Homepage curated artwork', images: [poster] }, '首页精选作品')
  await cms.publish('artworks', { title: 'Unselected homepage artwork', images: [poster] }, '未精选的首页作品')
  const exhibition = await cms.publish('exhibitions', {
    title: 'Featured archive exhibition', startDate: '2073-01-01', poster,
  }, '精选档案展览')
  const article = await cms.publish('articles', {
    title: 'Featured archive essay', summary: 'The article summary is separate.',
  }, '精选档案文章')
  const quote = await cms.create('quotes', {
    text: 'A quote selected in the CMS.', sourceArticle: article, _status: 'published',
  }, '?locale=en')
  const home = await cms.request.post('/api/globals/homePage?locale=en', {
    headers: cms.headers, data: {
      featuredArtwork: work, otherWorks: [work], studioLogo: poster, studioEmail: 'studio@example.test',
      studioWechatId: 'yyh_studio_test', studioWechatQr: poster,
      featuredPortrait: poster, featuredExhibitions: [exhibition], quotes: [quote], _status: 'published',
    },
  })
  expect(home.ok(), await home.text()).toBeTruthy()
  const aboutQuote = await cms.create('quotes', { text: '来自后台的语录', _status: 'published' }, '?locale=zh')
  const about = await cms.request.post('/api/globals/aboutPage?locale=zh', {
    headers: cms.headers, data: {
      title: '档案馆简介',
      biography: plainTextBody(['生平第一段。', '生平第二段。']),
      quotes: [aboutQuote],
      collections: '档案馆馆藏',
    },
  })
  expect(about.ok(), await about.text()).toBeTruthy()
  const settings = '/api/globals/siteSettings'
  const data = { seo: { title: 'Archive' } }
  expect((await cms.request.post(settings, { headers: cms.headers, data })).status()).toBe(403)
  await signInPageWithMfaSession(page, 'admin')
  const saved = await page.request.post(settings, { headers: cms.headers, data })
  expect(saved.ok(), await saved.text()).toBeTruthy()
  await page.context().clearCookies()

  await page.goto('/en')
  const hero = page.getByRole('region', { name: 'Artist and featured work' })
  await expect(hero.getByRole('link', { name: /Homepage curated artwork/ })).toHaveAttribute('href', '/en/works/homepage-curated-artwork')
  const selectedWorks = page.getByRole('region', { name: 'Works', exact: true })
  await expect(selectedWorks.getByRole('link', { name: /Homepage curated artwork/ })).toBeVisible()
  await expect(selectedWorks.getByRole('link', { name: /Unselected homepage artwork/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Featured archive exhibition/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /A quote selected in the CMS/ }).first()).toHaveAttribute('href', '/en/articles/featured-archive-essay')
  await expect(page.getByText('A quote selected in the CMS.', { exact: true }).first()).toBeVisible()
  const studioEn = page.getByRole('region', { name: 'Studio', exact: true })
  const emailLink = studioEn.getByRole('link', { name: 'Email', exact: true })
  await expect(emailLink).toHaveAttribute('href', 'mailto:studio@example.test')
  const wechatTrigger = studioEn.getByRole('button', { name: 'WeChat', exact: true })
  await expect(emailLink).toHaveCSS('color', 'rgb(51, 51, 51)')
  await expect(wechatTrigger).toHaveCSS('color', 'rgb(51, 51, 51)')
  await wechatTrigger.click()
  const dialog = page.getByRole('dialog', { name: 'WeChat' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('yyh_studio_test')).toBeVisible()
  await expect(dialog.getByRole('img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(wechatTrigger).toBeFocused()
  await wechatTrigger.click()
  await dialog.getByRole('button', { name: 'Close WeChat dialog', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('contentinfo').getByRole('link', { name: '沪公网安备 31011702892958号', exact: true })).toBeVisible()

  await page.goto('/zh')
  const studioZh = page.getByRole('region', { name: '工作室', exact: true })
  await expect(studioZh.getByRole('link', { name: 'Email', exact: true })).toHaveAttribute('href', 'mailto:studio@example.test')
  await expect(studioZh.getByRole('button', { name: 'WeChat', exact: true })).toBeVisible()

  await page.goto('/zh/about')
  await expect(page.getByRole('heading', { name: '档案馆简介' })).toBeVisible()
  await expect(page.getByText('生平第二段。')).toBeVisible()
  await expect(page.getByText('来自后台的语录')).toBeVisible()
  await expect(page.getByText('档案馆馆藏')).toBeVisible()
  await expect(page.getByRole('link', { name: /联系工作室|Contact/ })).toHaveCount(0)
  await expect(page.getByRole('contentinfo').getByRole('link', { name: '沪ICP备2026041489号', exact: true })).toBeVisible()

  const cleared = await cms.request.post('/api/globals/homePage?locale=en', {
    headers: cms.headers, data: { studioEmail: '', studioWechatId: '', studioWechatQr: null, _status: 'published' },
  })
  expect(cleared.ok(), await cleared.text()).toBeTruthy()
  await page.goto('/en')
  await expect(page.getByRole('region', { name: 'Studio', exact: true }).getByRole('link', { name: 'Email', exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Studio', exact: true }).getByRole('button', { name: 'WeChat', exact: true })).toHaveCount(0)
  const robots = await (await request.get('/robots.txt')).text()
  expect(robots).toContain('Disallow: /admin')
  expect(robots).toContain('Disallow: /api')
  expect(robots).toContain(`Sitemap: ${baseURL}/sitemap.xml`)
})

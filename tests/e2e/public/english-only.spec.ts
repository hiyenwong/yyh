import { expect, test, type Page } from '@playwright/test'
import { icpRecord } from '../../../src/lib/icp'
import { bilingual } from './mode'

// HIY-91: while only English is public, nothing a visitor can read, hear or copy from a public page is Chinese.
// The sole lawful exception is the ICP filing link in footer.site-icp (lang="zh-Hans"); nothing else may contain Han text or zh lang attributes.
const HAN = /\p{Script=Han}/u
test.skip(bilingual, 'single-language group: the bilingual group keeps the Chinese pages')

const routes = [
  '/en', '/en/works', '/en/works?genre=figure&sort=title-asc', '/en/works/circle', '/en/timeline', '/en/timeline?types=exhibition',
  '/en/about', '/en/search', '/en/search?q=catalogue', '/en/search?q=absent-archive-query', '/en/search?q=a',
  '/en/exhibitions/early-experience-and-last-style', '/en/articles/yu-youhan-and-his-mountains', '/en/publications/exhibition-catalogue',
  '/en/works/unpublished-example', '/en/no-such-section/no-such-page',
]

/** Everything readable on the page except the single lawful ICP footer link: text nodes, title, meta, accessible names, alt text and JSON-LD. */
async function readableExcludingIcp(page: Page): Promise<{ text: string; unexpectedZhLangs: string[] }> {
  return page.evaluate(({ icpNumber, icpHref }) => {
    const icpLinks = [...document.querySelectorAll<HTMLAnchorElement>('footer.site-icp > a')]
    const allowedIcp = icpLinks.length === 1
      && icpLinks[0].href === icpHref
      && icpLinks[0].getAttribute('lang') === 'zh-Hans'
      && icpLinks[0].textContent?.trim() === icpNumber
      ? icpLinks[0]
      : null

    const parts: string[] = [document.title]
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (!parent || parent.closest('script, style, noscript, template')) continue
      if (allowedIcp && (parent === allowedIcp || allowedIcp.contains(parent))) continue
      parts.push(node.nodeValue ?? '')
    }
    document.querySelectorAll('meta[content]').forEach((meta) => parts.push(meta.getAttribute('content') ?? ''))
    document.querySelectorAll('[aria-label],[alt],[title],[placeholder],[value]').forEach((element) => {
      for (const name of ['aria-label', 'alt', 'title', 'placeholder']) parts.push(element.getAttribute(name) ?? '')
    })
    document.querySelectorAll('script[type="application/ld+json"]').forEach((script) => parts.push(script.textContent ?? ''))
    document.querySelectorAll('link[rel=alternate]').forEach((link) => parts.push(link.getAttribute('hreflang') ?? ''))

    const unexpectedZhLangs = [...document.querySelectorAll('[lang="zh"], [lang="zh-Hans"], [lang="zh-CN"]')]
      .filter((element) => element !== allowedIcp)
      .map((element) => `${element.tagName.toLowerCase()}[lang=${element.getAttribute('lang')}]:${element.textContent?.trim().slice(0, 40) ?? ''}`)

    return { text: parts.join('\n'), unexpectedZhLangs }
  }, { icpNumber: icpRecord.number, icpHref: icpRecord.href })
}

test('no English public page carries Chinese text, titles, metadata or JSON-LD', async ({ page }) => {
  test.setTimeout(120_000)
  for (const route of routes) {
    await page.goto(route)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    const { text, unexpectedZhLangs } = await readableExcludingIcp(page)
    expect(HAN.test(text), `${route}: ${text.match(/.{0,20}\p{Script=Han}+.{0,20}/u)?.[0]}`).toBe(false)
    expect(unexpectedZhLangs, `${route} unexpected zh lang attributes`).toEqual([])
  }
})

test('the header offers no language entry and the search icon closes the row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/en/works')
  const header = page.getByRole('banner')
  await expect(header.getByRole('link', { name: /^(中|EN)$/ })).toHaveCount(0)
  await expect(header.locator('a[href^="/zh"]')).toHaveCount(0)
  const mark = await header.getByRole('link', { name: 'YU YOUHAN ARCHIVE', exact: true }).boundingBox()
  const search = await header.getByRole('link', { name: 'Search', exact: true }).boundingBox()
  expect(Math.abs((mark!.x + mark!.width) - (search!.x + search!.width))).toBeLessThan(2)
})

test('pages carry a canonical link, no hreflang group and no og:locale', async ({ page }) => {
  for (const route of ['/en', '/en/works', '/en/works/circle', '/en/about']) {
    await page.goto(route)
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', new RegExp(`${route}$`))
    await expect(page.locator('link[rel=alternate][hreflang]')).toHaveCount(0)
    await expect(page.locator('meta[property="og:locale"], meta[property="og:locale:alternate"]')).toHaveCount(0)
  }
})

test('the 404 page says so in English only', async ({ page }) => {
  const response = await page.goto('/en/works/unpublished-example')
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible()
  await expect(page.locator('main a[href^="/zh"]')).toHaveCount(0)
  await expect(page).toHaveTitle('Page not found | Yu Youhan Archive')
})

test('Chinese addresses answer 307 to the English page and keep the path and query', async ({ request }) => {
  const cases: Array<[string, string]> = [
    ['/zh', '/en'], ['/zh?source=test', '/en?source=test'], ['/zh/works', '/en/works'],
    ['/zh/works?genre=figure&sort=title-asc&page=2', '/en/works?genre=figure&sort=title-asc&page=2'],
    ['/zh/works/circle', '/en/works/circle'], ['/zh/timeline?types=exhibition&brief=off', '/en/timeline?types=exhibition&brief=off'],
    ['/zh/about', '/en/about'], ['/zh/search?q=catalogue', '/en/search?q=catalogue'],
    ['/zh/exhibitions/early-experience-and-last-style', '/en/exhibitions/early-experience-and-last-style'],
    ['/zh/no-such-page', '/en/no-such-page'], ['/zh/previews', '/en/previews'], ['/zh/preview-not', '/en/preview-not'],
  ]
  for (const [from, to] of cases) {
    const response = await request.get(from, { maxRedirects: 0 })
    expect(response.status(), from).toBe(307)
    expect(response.headers().location, from).toMatch(new RegExp(`${to.replace(/[?.]/g, '\\$&')}$`))
  }
})

test('Chinese draft previews are not redirected', async ({ request }) => {
  for (const path of ['/zh/preview/home', '/zh/preview/artworks/1', '/zh/preview']) {
    const response = await request.get(path, { maxRedirects: 0 })
    expect(response.status(), path).not.toBe(307)
    expect(response.headers().location ?? '', path).not.toMatch(/\/en(\/|$)/)
  }
})

test('the public APIs refuse Chinese and still answer English', async ({ request }) => {
  expect((await request.get('/api/search?locale=zh&q=catalogue')).status()).toBe(400)
  expect((await request.get('/api/timeline?locale=zh&from=1990&to=1999')).status()).toBe(400)
  expect((await request.get('/api/search?locale=en&q=catalogue')).status()).toBe(200)
  expect((await request.get('/api/timeline?locale=en&from=1990&to=1999')).status()).toBe(200)
  expect((await request.get('/api/search?q=catalogue')).status()).toBe(200)
})

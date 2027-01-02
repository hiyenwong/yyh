import { expect, test } from '@playwright/test'
import { bilingual } from './mode'

// HIY-114: the header renders inside a Suspense boundary, so the served HTML contains the
// server-rendered fallback until hydration (or forever, for crawlers without JavaScript). Every
// copy of the language switch link in that HTML must already point at the other language's same
// pathname with the full query string, never at the language root.
const switchLink = /<a[^>]*class="[^"]*langSwitch[^"]*"[^>]*href="([^"]*)"/g

const servedHtmlCases = [
  {
    title: 'work detail',
    path: '/en/works/figure-study?genre=figure&sort=date-desc',
    href: '/zh/works/figure-study?genre=figure&amp;sort=date-desc',
  },
  {
    title: 'exhibition detail with a back target',
    path: '/en/exhibitions/early-experience-and-last-style?back=%2Fen%2Fworks%3Fgenre%3Dfigure',
    href: '/zh/exhibitions/early-experience-and-last-style?back=%2Fen%2Fworks%3Fgenre%3Dfigure',
  },
  {
    title: 'publication detail with a back target',
    path: '/zh/publications/exhibition-catalogue?back=%2Fzh%2Fworks',
    href: '/en/publications/exhibition-catalogue?back=%2Fzh%2Fworks',
  },
  {
    title: 'search with a term, categories and a page',
    path: '/en/search?q=circle&in=work&page=2',
    href: '/zh/search?q=circle&amp;in=work&amp;page=2',
  },
  {
    title: 'search carrying a back target',
    path: '/zh/search?q=%E5%9C%86&in=work%2Cpublication&back=%2Fzh%2Fworks',
    href: '/en/search?q=%E5%9C%86&amp;in=work%2Cpublication&amp;back=%2Fzh%2Fworks',
  },
]

for (const { title, path, href } of servedHtmlCases) {
  test(`served HTML language switch on ${title} keeps pathname and query`, async ({ page }) => {
    test.skip(!bilingual, 'bilingual group: needs the Chinese public pages')
    const html = await (await page.request.get(path)).text()
    const hrefs = [...html.matchAll(switchLink)].map((match) => match[1])
    expect(hrefs.length).toBeGreaterThan(0)
    for (const found of hrefs) expect(found).toBe(href)
  })
}

test('clicking the language switch before hydration keeps pathname and query', async ({ browser }) => {
  test.skip(!bilingual, 'bilingual group: needs the Chinese public pages')
  // No JavaScript runs at all here: the browser shows exactly the served HTML, which is also the
  // state every visitor is in until hydration swaps the Suspense fallback for the resolved header.
  // The works list reliably streams its header fallback before the boundary resolves, so this
  // exercises the fallback copy of the link.
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/en/works?genre=figure&sort=title-asc')
  const languageSwitch = page.getByRole('link', { name: '中', exact: true }).locator('visible=true')
  await expect(languageSwitch).toHaveAttribute('href', '/zh/works?genre=figure&sort=title-asc')
  await languageSwitch.click()
  await expect(page).toHaveURL(/\/zh\/works\?genre=figure&sort=title-asc$/)
  await expect(page.getByRole('heading', { name: '作品', exact: true })).toBeVisible()
  await context.close()
})

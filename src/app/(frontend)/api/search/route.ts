import { searchArchive } from '../../../../lib/content/search'
import { hasInvalidSearchCategory, paramsFromUrl, parseSearchCategories, positivePage, searchText, validSearchText } from '../../../../lib/content/queries'
import { isPublicLocale } from '../../../../i18n/public-locales'
import { entryHref } from '../../../../lib/content/types'

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const locale = url.searchParams.get('locale') ?? 'en'
  const params = paramsFromUrl(url)
  const query = searchText(params)
  const page = positivePage(params)
  const categories = parseSearchCategories(params)
  if ((locale !== 'en' && locale !== 'zh') || !isPublicLocale(locale) || !validSearchText(query) || !page || hasInvalidSearchCategory(params)) {
    return Response.json({ error: 'Invalid search parameters' }, { status: 400 })
  }
  const results = await searchArchive(locale, query, page, categories)
  const docs = results.docs.map((entry) => ({
    type: entry.type, title: entry.title, summary: entry.summary, date: entry.date, href: entryHref(locale, entry),
  }))
  return Response.json({ ...results, docs })
}

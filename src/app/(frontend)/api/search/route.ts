import { getArchive } from '../../../../lib/content/archive'
import { paramsFromUrl, positivePage, searchEntries, searchText, validSearchText } from '../../../../lib/content/queries'
import { entryHref } from '../../../../lib/content/types'

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const locale = url.searchParams.get('locale') ?? 'en'
  const params = paramsFromUrl(url)
  const query = searchText(params)
  const page = positivePage(params)
  if ((locale !== 'en' && locale !== 'zh') || !validSearchText(query) || !page) {
    return Response.json({ error: 'Invalid search parameters' }, { status: 400 })
  }
  const { entries } = await getArchive(locale)
  const results = searchEntries(entries, query, locale)
  const totalPages = Math.ceil(results.length / 20)
  const docs = results.slice((page - 1) * 20, page * 20).map((entry) => ({
    type: entry.type, title: entry.title, summary: entry.summary, date: entry.date, href: entryHref(locale, entry),
  }))
  return Response.json({
    docs, totalDocs: results.length, page, totalPages,
    hasNextPage: page < totalPages, hasPrevPage: page > 1 && totalPages > 0,
  })
}

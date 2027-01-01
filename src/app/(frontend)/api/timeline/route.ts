import { getArchive } from '../../../../lib/content/archive'
import { paramsFromUrl, timelineEntries } from '../../../../lib/content/queries'
import { isPublicLocale } from '../../../../i18n/public-locales'
import { entryHref } from '../../../../lib/content/types'

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const locale = url.searchParams.get('locale') ?? 'en'
  if ((locale !== 'en' && locale !== 'zh') || !isPublicLocale(locale)) {
    return Response.json({ error: 'Invalid locale' }, { status: 400 })
  }
  const { entries } = await getArchive(locale)
  const rows = new Map<number, { type: string; title: string; dateValue: string; summary?: string; href: string }[]>()
  for (const entry of timelineEntries(entries, paramsFromUrl(url), locale)) {
    const year = Number(entry.date.slice(0, 4))
    if (!year) continue
    const row = rows.get(year) ?? []
    row.push({ type: entry.type, title: entry.title, dateValue: entry.date, summary: entry.summary, href: entryHref(locale, entry) })
    rows.set(year, row)
  }
  return Response.json([...rows].map(([year, entries]) => ({ year, entries })))
}

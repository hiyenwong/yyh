import { selectedIds } from '../../lib/content/home-selection'
import { publishedLanguages } from '../../lib/content/languages'

export type QuoteRecord = { id: number; text?: { en?: string | null; zh?: string | null }; _status?: unknown }

async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store', signal })
  if (!response.ok) throw new Error(`${url} returned ${response.status}`)
  return await response.json() as T
}

// `api` is the REST address of the admin, for example "/api".
export async function aboutQuoteIds(api: string, signal?: AbortSignal): Promise<number[]> {
  const about = await read<{ quotes?: unknown }>(`${api}/globals/aboutPage?depth=0`, signal)
  return selectedIds(about.quotes)
}

// The public records, with both languages. A reader who does not manage quotes gets the published ones only.
export async function liveQuotes(api: string, ids: number[], signal?: AbortSignal): Promise<QuoteRecord[]> {
  if (!ids.length) return []
  const query = new URLSearchParams({ locale: 'all', depth: '0', pagination: 'false', 'where[id][in]': ids.join(',') })
  return (await read<{ docs: QuoteRecord[] }>(`${api}/quotes?${query}`, signal)).docs
}

export const isPublic = (quote: QuoteRecord): boolean => publishedLanguages(quote._status).length > 0

// The ids that a bulk request of the list would touch. Payload's own first clause leaves drafts out; the
// server drops it as well (listWhere), so that a public quote with a newer draft is still counted.
export async function listedQuoteIds(api: string, search: URLSearchParams, signal?: AbortSignal): Promise<number[]> {
  const query = new URLSearchParams(search)
  query.delete('where[and][0][_status][not_equals]')
  query.delete('select')
  query.set('draft', 'true')
  query.set('depth', '0')
  query.set('pagination', 'false')
  return (await read<{ docs: { id: number }[] }>(`${api}/quotes?${query}`, signal)).docs.map(({ id }) => id)
}

import type { ArchiveEntry } from './types'

export type SearchParams = Record<string, string | string[] | undefined>
export const sortOptions = ['date-desc', 'date-asc', 'title-asc', 'size-desc', 'size-asc'] as const
export type SortOption = (typeof sortOptions)[number]
export const sizes = ['s', 'm', 'l'] as const
export const pageSizes = [20, 40, 60] as const
export type PageSize = (typeof pageSizes)[number]
export type WorksControlState = {
  genre: string[]
  medium: string[]
  support: string[]
  size: string[]
  from?: string
  to?: string
  sort: SortOption
  perPage: PageSize
  page: number
}
export const decades = [1970, 1980, 1990, 2000, 2010] as const
export const entryTypes = ['biography', 'artwork', 'exhibition', 'article', 'publication'] as const
export const searchCategories = ['work', 'exhibition', 'literature', 'publication', 'news'] as const
export type SearchCategory = (typeof searchCategories)[number]

const genreOrder = ['figure', 'abstract', 'landscape'] as const

export function values(params: SearchParams, key: string): string[] {
  const value = params[key]
  return [...new Set((typeof value === 'string' ? [value] : value ?? []).flatMap((part) => part.split(',')).filter(Boolean))]
}

export function positivePage(params: SearchParams): number {
  const value = values(params, 'page')[0]
  if (value === undefined) return 1
  const page = Number(value)
  return /^\d+$/.test(value) && Number.isSafeInteger(page) && page >= 1 ? page : 0
}

export function clampPage(params: SearchParams, totalPages: number): number {
  const maxPage = Math.max(1, totalPages)
  const jump = values(params, 'goToPage')[0]
  const parsed = jump === undefined ? positivePage(params) : resolveGoToPage(jump, maxPage) ?? positivePage(params)
  return parsed < 1 ? 1 : Math.min(parsed, maxPage)
}

/** Server snapshots and external navigations use the same validated filter state. */
export function worksControlState(params: SearchParams, totalPages = Number.MAX_SAFE_INTEGER): WorksControlState {
  const range = resolvedYearRange(params)
  return {
    genre: values(params, 'genre'), medium: values(params, 'medium'),
    support: values(params, 'support'), size: values(params, 'size'),
    from: range.from?.toString(), to: range.to?.toString(),
    sort: parseSort(params), perPage: pageSize(params), page: clampPage(params, totalPages),
  }
}

export function pageSize(params: SearchParams): PageSize {
  const raw = values(params, 'perPage')[0]
  if (raw === '40') return 40
  if (raw === '60') return 60
  return 20
}

export function parseSort(params: SearchParams): SortOption {
  const list = values(params, 'sort')
  const value = list.at(-1)
  return (sortOptions as readonly string[]).includes(value ?? '') ? (value as SortOption) : 'date-desc'
}

/** Resolves Go to Page input: returns null for blank/0/non-numeric (restore current page), clamps any positive integer > totalPages (including > MAX_SAFE_INTEGER) to last page. */
export function resolveGoToPage(raw: string, totalPages: number): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const stripped = trimmed.replace(/^0+/, '')
  if (!stripped) return null
  const maxPage = Math.max(1, totalPages)
  const parsed = Number(stripped)
  if (!Number.isSafeInteger(parsed)) return maxPage
  return Math.min(parsed, maxPage)
}

export function yearParam(params: SearchParams, key: 'from' | 'to' | 'year' | 'decade' | 'prevDecade'): number | undefined {
  const value = values(params, key)[0]
  if (!value || !/^\d{4}$/.test(value)) return undefined
  const parsed = Number(value)
  return parsed >= 1000 && parsed <= 2999 ? parsed : undefined
}

function parseYearString(raw?: string): { from?: number; to?: number } | null {
  if (!raw) return null
  if (/^\d{4}$/.test(raw)) {
    const parsed = Number(raw)
    return parsed >= 1000 && parsed <= 2999 ? { from: parsed, to: parsed } : null
  }
  const custom = /^(\d{4})?-(\d{4})?$/.exec(raw)
  if (!custom) return null
  const from = custom[1] ? Number(custom[1]) : undefined
  const to = custom[2] ? Number(custom[2]) : undefined
  const validFrom = from !== undefined && from >= 1000 && from <= 2999 ? from : undefined
  const validTo = to !== undefined && to >= 1000 && to <= 2999 ? to : undefined
  if ((validFrom !== undefined || validTo !== undefined) && (validFrom === undefined || validTo === undefined || validFrom <= validTo)) {
    return { from: validFrom, to: validTo }
  }
  return null
}

function validDecadeList(params: SearchParams): number[] {
  return values(params, 'decade')
    .filter((value) => /^\d{4}$/.test(value))
    .map(Number)
    .filter((value) => (decades as readonly number[]).includes(value))
}

export function resolvedYearRange(params: SearchParams): { from?: number; to?: number } {
  const rawYear = values(params, 'year')[0]
  const prevYear = values(params, 'prevYear')[0]
  const parsedYear = parseYearString(rawYear)

  const prevDecade = yearParam(params, 'prevDecade')
  const submittedDecades = validDecadeList(params)
  const newDecade = prevDecade !== undefined
    ? submittedDecades.find((value) => value !== prevDecade)
    : undefined
  const chosenDecade = newDecade ?? submittedDecades[0]

  // When a no-JS form submits both an unchanged previous year and a newly checked decade, prefer the new decade.
  if (parsedYear && chosenDecade !== undefined && prevYear !== undefined && rawYear === prevYear) {
    return { from: chosenDecade, to: chosenDecade + 9 }
  }
  if (parsedYear) return parsedYear
  if (chosenDecade !== undefined) {
    return { from: chosenDecade, to: chosenDecade + 9 }
  }
  const from = yearParam(params, 'from')
  const to = yearParam(params, 'to')
  if (from !== undefined && to !== undefined && from > to) return {}
  return { from, to }
}

export function selectedDecade(params: SearchParams): number | undefined {
  const { from, to } = resolvedYearRange(params)
  return from !== undefined && to === from + 9 && (decades as readonly number[]).includes(from) ? from : undefined
}

export type YearDropdownSelection = { value: string; label: string; custom: boolean }

export function selectedYearDropdown(params: SearchParams): YearDropdownSelection | undefined {
  if (selectedDecade(params) !== undefined) return undefined
  const { from, to } = resolvedYearRange(params)
  if (from !== undefined && to !== undefined) {
    if (from === to) return { value: String(from), label: String(from), custom: false }
    return { value: `${from}-${to}`, label: `${from}–${to}`, custom: true }
  }
  if (from !== undefined) return { value: `${from}-`, label: `${from}–`, custom: true }
  if (to !== undefined) return { value: `-${to}`, label: `–${to}`, custom: true }
  return undefined
}

export function yearMatches(date: string, params: SearchParams) {
  const { from, to } = resolvedYearRange(params)
  if (from === undefined && to === undefined) return true
  const year = Number(date.slice(0, 4))
  return year !== 0 && (from === undefined || year >= from) && (to === undefined || year <= to)
}

export function workYears(entries: ArchiveEntry[], extraYear?: number): number[] {
  const found = new Set<number>()
  for (const entry of entries) {
    if (entry.type !== 'artwork') continue
    const raw = entry.date.slice(0, 4)
    if (!/^\d{4}$/.test(raw)) continue
    const year = Number(raw)
    if (year >= 1000 && year <= 2999) found.add(year)
  }
  if (extraYear !== undefined && extraYear >= 1000 && extraYear <= 2999) found.add(extraYear)
  return [...found].sort((left, right) => right - left)
}

/** Orders existing genre terms per Modao (Figure, Abstract, landscape, then any extras) without fabricating absent terms. */
export function formatWorkGenres(
  terms: { name: string; slug: string }[],
  locale: 'en' | 'zh',
): { name: string; slug: string }[] {
  const rank = (slug: string) => {
    const index = (genreOrder as readonly string[]).indexOf(slug)
    return index === -1 ? genreOrder.length : index
  }
  return [...terms]
    .sort((left, right) => rank(left.slug) - rank(right.slug))
    .map((term) => ({
      slug: term.slug,
      name: locale === 'en' && term.slug === 'landscape' && term.name === 'Landscape' ? 'landscape' : term.name,
    }))
}

export function paginationItems(currentPage: number, totalPages: number): (number | 'ellipsis')[] {
  const total = Math.max(1, totalPages)
  const current = Math.min(Math.max(1, currentPage), total)
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)
  if (current <= 4) return [1, 2, 3, 4, 5, 'ellipsis', total]
  if (current >= total - 3) return [1, 'ellipsis', total - 4, total - 3, total - 2, total - 1, total]
  return [1, 'ellipsis', current - 1, current, current + 1, 'ellipsis', total]
}

export function queryString(params: SearchParams, changes: SearchParams = {}): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries({ ...params, ...changes })) {
    for (const part of typeof value === 'string' ? [value] : value ?? []) {
      if (part) query.append(name, part)
    }
  }
  return query.size ? '?' + query.toString() : ''
}

const timelineContextKeys = ['types', 'articleKind', 'brief', 'from', 'to']

/** Query for the timeline page a visitor came from; only known filters survive, so the link cannot be abused. */
export function timelineReturnQuery(raw: string | string[] | undefined, fallback: SearchParams): string {
  const source = new URLSearchParams(typeof raw === 'string' ? raw : '')
  const kept: SearchParams = {}
  for (const key of timelineContextKeys) {
    const found = source.getAll(key).filter((value) => /^[\w,-]{1,80}$/.test(value))
    if (found.length) kept[key] = found
  }
  return queryString(Object.keys(kept).length ? kept : fallback)
}

// Newest first, undated last. Works of the same date follow their titles; there is no hand-set order.
function compareWorksByDateThenTitle(left: ArchiveEntry, right: ArchiveEntry, locale: string): number {
  return right.date.localeCompare(left.date) || left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug)
}

export function listWorks(entries: ArchiveEntry[], params: SearchParams, locale: string): ArchiveEntry[] {
  const facets = (['genre', 'medium', 'support'] as const).map((key) => [key, values(params, key)] as const)
  const size = values(params, 'size')
  const sort = parseSort(params)
  return entries.filter((entry) => entry.type === 'artwork'
    && yearMatches(entry.date, params)
    && (!size.length || size.includes(entry.size ?? 'unknown'))
    && facets.every(([facet, selected]) => !selected.length || selected.some((value) => entry[facet]?.includes(value))))
    .sort((left, right) => {
      if (sort !== 'title-asc') {
        // Missing values belong at the end in either direction. Zero area is
        // a real measurement; keep the existing comparator and tie-breaks.
        const missingLeft = sort.startsWith('size-') ? left.area == null : !left.date
        const missingRight = sort.startsWith('size-') ? right.area == null : !right.date
        if (missingLeft !== missingRight) return missingLeft ? 1 : -1
      }
      switch (sort) {
        case 'title-asc': return left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug)
        case 'date-asc': return left.date.localeCompare(right.date) || left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug)
        case 'size-asc': return (left.area ?? 0) - (right.area ?? 0) || compareWorksByDateThenTitle(left, right, locale)
        case 'size-desc': return (right.area ?? 0) - (left.area ?? 0) || compareWorksByDateThenTitle(left, right, locale)
        default: return compareWorksByDateThenTitle(left, right, locale)
      }
    })
}

export function searchText(params: SearchParams): string {
  const value = params.q
  return (typeof value === 'string' ? value : value?.[0] ?? '').trim()
}

export function validSearchText(query: string): boolean {
  const length = [...query].length
  return length >= 2 && length <= 80
}

export function parseSearchCategories(params: SearchParams): SearchCategory[] {
  const raw = values(params, 'in').map((item) => item.toLowerCase())
  return searchCategories.filter((category) => raw.includes(category))
}

export function hasInvalidSearchCategory(params: SearchParams): boolean {
  const raw = values(params, 'in').map((item) => item.toLowerCase())
  return raw.some((item) => !(searchCategories as readonly string[]).includes(item))
}

export function entrySearchCategory(entry: Pick<ArchiveEntry, 'type' | 'category'>): SearchCategory | null {
  switch (entry.type) {
    case 'artwork': return 'work'
    case 'exhibition': return 'exhibition'
    case 'publication': return 'publication'
    case 'article': return entry.category === 'news' ? 'news' : 'literature'
    default: return null
  }
}

export function safeSearchBack(raw: string | string[] | undefined, locale: string, basePath = ''): string {
  const fallback = `/${locale}`
  let candidate = (typeof raw === 'string' ? raw : raw?.[0] ?? '').trim()
  if (!candidate || candidate.length > 240) return fallback
  if (candidate.startsWith('//') || candidate.includes('\\') || /[\u0000-\u001f\u007f]/.test(candidate)) return fallback
  const normalizedBase = basePath.replace(/\/+$/, '')
  if (normalizedBase && (candidate === normalizedBase || candidate.startsWith(`${normalizedBase}/`))) {
    candidate = candidate.slice(normalizedBase.length) || '/'
  }
  const prefix = `/${locale}`
  if (candidate !== prefix && !candidate.startsWith(`${prefix}/`) && !candidate.startsWith(`${prefix}?`)) return fallback
  const [pathname] = candidate.split('?')
  if (/^\/(en|zh)\/search\/?$/.test(pathname)) return fallback
  return candidate
}

export function searchEntries(
  entries: ArchiveEntry[],
  query: string,
  locale: string,
  categories: readonly SearchCategory[] = [],
): ArchiveEntry[] {
  const needle = query.toLocaleLowerCase(locale)
  const allowed = categories.length ? new Set<SearchCategory>(categories) : null
  const matched = entries.filter((entry) => {
    const category = entrySearchCategory(entry)
    if (!category || (allowed && !allowed.has(category))) return false
    return [entry.title, entry.summary, entry.author, ...(entry.details ?? []), entry.dimensions]
      .some((text) => text?.toLocaleLowerCase(locale).includes(needle))
  })
  return matched.sort((left, right) => {
    const leftRank = searchCategories.indexOf(entrySearchCategory(left)!)
    const rightRank = searchCategories.indexOf(entrySearchCategory(right)!)
    return leftRank - rightRank
  })
}

export function timelineTypes(params: SearchParams) {
  const selected = values(params, 'types')
  return selected.length ? entryTypes.filter((type) => selected.includes(type)) : ['biography']
}

export function timelineEntries(entries: ArchiveEntry[], params: SearchParams, locale = 'en'): ArchiveEntry[] {
  const types = timelineTypes(params)
  return entries.filter((entry) => types.includes(entry.type) && yearMatches(entry.date, params))
    .sort((left, right) => right.date.localeCompare(left.date) || left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug))
}

export function paramsFromUrl(url: URL): SearchParams {
  const params: SearchParams = Object.create(null)
  for (const name of url.searchParams.keys()) params[name] = url.searchParams.getAll(name)
  return params
}

/** Canonicalizes a works catalogue route (stripping any basePath prefix and normalizing parameter order/defaults) for scroll-return matching. */
export function canonicalWorksRoute(route: string): string {
  const url = new URL(route, 'https://archive.local')
  const pathname = url.pathname.replace(/^.*\/((?:en|zh)\/works(?:\/.*)?)$/, '/$1')
  const params = paramsFromUrl(url)
  const range = resolvedYearRange(params)
  const sort = parseSort(params)
  const perPage = pageSize(params)
  const page = positivePage(params)
  const normalized: SearchParams = {
    genre: values(params, 'genre').sort(),
    medium: values(params, 'medium').sort(),
    support: values(params, 'support').sort(),
    size: values(params, 'size').sort(),
    from: range.from?.toString(),
    to: range.to?.toString(),
    sort: sort === 'date-desc' ? undefined : sort,
    perPage: perPage === 20 ? undefined : String(perPage),
    page: page > 1 ? String(page) : undefined,
  }
  return pathname + queryString(normalized)
}

export type OptimisticSyncState<T> = { key: string; epoch: number; pending: T | null }

/** Accept matching snapshots; preserve a newer pending intent across older responses. */
export function syncOptimisticState<T>(current: OptimisticSyncState<T>, nextKey: string, pendingKey?: string, responseKey = nextKey): OptimisticSyncState<T> {
  // The latest request may legitimately be normalized by the server (for
  // example page 2 becomes page 1 after a filter reduces the result count).
  if (current.pending && pendingKey !== undefined && pendingKey === responseKey) return { key: nextKey, epoch: current.epoch + 1, pending: null }
  if (current.key === nextKey) return current
  // An older in-flight response must not replace a newer user intent.
  if (current.pending && pendingKey !== undefined && pendingKey !== nextKey) return { ...current, key: nextKey }
  return { key: nextKey, epoch: current.epoch + 1, pending: null }
}

/** Resolves the base state for the next optimistic update, ignoring stale refs from earlier epochs. */
export function resolveOptimisticBase<T>(
  latest: { epoch: number; state: T } | null,
  epoch: number,
  initial: T,
): T {
  return latest && latest.epoch === epoch ? latest.state : initial
}

/** Returns true only for unmodified primary-button clicks so modifier/middle clicks keep native browser behavior (e.g. open in new tab). */
export function isPlainLeftClick(event: {
  button: number
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

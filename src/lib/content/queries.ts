import type { ArchiveEntry } from './types'

export type SearchParams = Record<string, string | string[] | undefined>
export const sortOptions = ['date-desc', 'date-asc', 'title-asc', 'size-desc', 'size-asc'] as const
export const sizes = ['s', 'm', 'l', 'unknown'] as const
export const entryTypes = ['biography', 'artwork', 'exhibition', 'article', 'publication'] as const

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

export function yearParam(params: SearchParams, key: 'from' | 'to'): number | undefined {
  const value = values(params, key)[0]
  return value && /^\d{4}$/.test(value) ? Number(value) : undefined
}

export function yearMatches(date: string, params: SearchParams) {
  const from = yearParam(params, 'from')
  const to = yearParam(params, 'to')
  if (from === undefined && to === undefined) return true
  const year = Number(date.slice(0, 4))
  return year !== 0 && (from === undefined || year >= from) && (to === undefined || year <= to)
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

export function listWorks(entries: ArchiveEntry[], params: SearchParams, locale: string): ArchiveEntry[] {
  const facets = (['genre', 'medium', 'support'] as const).map((key) => [key, values(params, key)] as const)
  const size = values(params, 'size')
  const sort = values(params, 'sort')[0]
  return entries.filter((entry) => entry.type === 'artwork'
    && yearMatches(entry.date, params)
    && (!size.length || size.includes(entry.size ?? 'unknown'))
    && facets.every(([facet, selected]) => !selected.length || selected.some((value) => entry[facet]?.includes(value))))
    .sort((left, right) => {
      switch (sort) {
        case 'title-asc': return left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug)
        case 'date-asc': return left.date.localeCompare(right.date) || left.slug.localeCompare(right.slug)
        case 'size-asc': return (left.area ?? 0) - (right.area ?? 0) || left.slug.localeCompare(right.slug)
        case 'size-desc': return (right.area ?? 0) - (left.area ?? 0) || left.slug.localeCompare(right.slug)
        default: return right.date.localeCompare(left.date) || left.slug.localeCompare(right.slug)
      }
    })
}

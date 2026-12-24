import { publishedLanguages, type Language } from './languages'

export type SelectionItem = {
  id: number
  name: Partial<Record<Language, string>>
  meta: string[]
  thumbnail?: string
  published: Language[]
}

export function selectedIds(value: unknown): number[] {
  const items: unknown[] = Array.isArray(value) ? value : value == null ? [] : [value]
  return items.flatMap((item) => {
    const id = typeof item === 'object' && item !== null && 'id' in item ? item.id : item
    return typeof id === 'number' ? [id] : []
  })
}

function read(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

function filled(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function thumbnail(media: unknown): string | undefined {
  const sizes = read(media, 'sizes')
  return filled(read(media, 'thumbnailURL')) ?? filled(read(read(sizes, 'thumbnail'), 'url')) ?? filled(read(read(sizes, 'detail'), 'url')) ?? filled(read(media, 'url'))
}

// Reads one record from Payload's REST API, requested with every language included.
export function selectionItem(collection: 'artworks' | 'exhibitions' | 'quotes', doc: Record<string, unknown>): SelectionItem | null {
  if (typeof doc.id !== 'number') return null
  const names = collection === 'quotes' ? doc.text : doc.title
  const images = doc.images
  const meta = collection === 'artworks' ? [doc.year, doc.catalogueNumber]
    : collection === 'exhibitions' ? [filled(doc.startDate)?.slice(0, 4)] : []
  return {
    id: doc.id,
    name: { en: filled(read(names, 'en')), zh: filled(read(names, 'zh')) },
    meta: meta.flatMap((value) => value == null || value === '' ? [] : [String(value)]),
    thumbnail: thumbnail(collection === 'exhibitions' ? doc.poster : Array.isArray(images) ? images[0] : undefined),
    published: publishedLanguages(doc._status),
  }
}

// How many of the selected records a visitor sees in one language.
export function countShown(ids: number[], items: Map<number, SelectionItem>, locale: Language, limit: number): number {
  return Math.min(limit, ids.filter((id) => {
    const item = items.get(id)
    return item?.published.includes(locale) && item.name[locale]
  }).length)
}

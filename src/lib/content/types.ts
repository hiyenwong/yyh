import type { Artwork } from '../../payload-types'

export type EntryType = 'artwork' | 'exhibition' | 'article' | 'publication' | 'biography'
export type ArchiveImage = { url: string; alt: string; width: number; height: number; credit?: string; caption?: string; section?: string }
export type ArchiveEntry = {
  type: EntryType
  slug: string
  title: string
  date: string
  summary?: string
  body?: Artwork['body']
  images: ArchiveImage[]
  genre?: string[]
  medium?: string[]
  support?: string[]
  size?: 's' | 'm' | 'l' | 'unknown'
  area?: number
  displayOrder?: number
  details?: string[]
  metadata?: { label: string; value: string }[]
  location?: string[]
  dimensions?: string
  author?: string
  category?: string
  related?: string[]
  contents?: string
}
export type Archive = {
  entries: ArchiveEntry[]
  briefYear?: string
  intro?: string
  homeIntro?: string
  aboutTitle?: string
  biography?: Artwork['body']
  bioText?: string
  portrait?: ArchiveImage
  aboutPhotos?: ArchiveImage[]
  studioLogo?: ArchiveImage
  quoteBody?: Artwork['body']
  quote?: string
  collections?: string
  studioEmail?: string
  featured?: string
  featuredWorks?: string[]
  featuredPortrait?: ArchiveImage
  featuredExhibitions?: string[]
  featuredQuotes?: string[]
  terms: Record<'genre' | 'medium' | 'support', { name: string; slug: string }[]>
}

export const entryRoutes: Record<EntryType, string> = {
  artwork: 'works',
  exhibition: 'exhibitions',
  article: 'articles',
  publication: 'publications',
  biography: 'timeline',
}

export function entryHref(locale: string, entry: ArchiveEntry): string {
  if (entry.type === 'biography') return `/${locale}/timeline#${entry.slug}`
  return `/${locale}/${entryRoutes[entry.type]}/${entry.slug}`
}

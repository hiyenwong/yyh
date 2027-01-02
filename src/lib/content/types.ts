import type { Artwork } from '../../payload-types'
import type { HomeWorkGroup } from './home'

export type EntryType = 'artwork' | 'exhibition' | 'article' | 'publication' | 'biography'
export type ArchiveImage = { url: string; alt: string; width: number; height: number; credit?: string; caption?: string; section?: string }
export type RelatedExhibition = {
  slug: string
  title: string
  venue?: string
  city?: string
  country?: string
  startDate?: string
  year?: string
}
export type RelatedPublication = {
  slug: string
  title: string
  publisher?: string
  place?: string
  publishedAt?: string
  year?: string
}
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
  relatedExhibitions?: RelatedExhibition[]
  relatedPublications?: RelatedPublication[]
  contents?: string
}
export type ArchiveQuote = { key: string; text: string; author?: string; href?: string }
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
  collectionPhotos?: ArchiveImage[]
  aboutQuotes?: ArchiveQuote[]
  studioLogo?: ArchiveImage
  quoteBody?: Artwork['body']
  collections?: string
  studioEmail?: string
  studioWechatId?: string
  studioWechatQr?: ArchiveImage
  featured?: string
  homeWorks?: Record<HomeWorkGroup, string[]>
  featuredPortrait?: ArchiveImage
  featuredExhibitions?: string[]
  featuredQuotes?: ArchiveQuote[]
  terms: Record<'genre' | 'medium' | 'support', { name: string; slug: string }[]>
}

export const entryRoutes: Record<EntryType, string> = {
  artwork: 'works',
  exhibition: 'exhibitions',
  article: 'articles',
  publication: 'publications',
  biography: 'timeline',
}

export const entryCollections = {
  artwork: 'artworks',
  exhibition: 'exhibitions',
  article: 'articles',
  publication: 'publications',
  biography: 'biographyEvents',
} as const satisfies Record<EntryType, string>

export function entryHref(locale: string, entry: ArchiveEntry): string {
  if (entry.type === 'biography') return `/${locale}/timeline#${entry.slug}`
  return `/${locale}/${entryRoutes[entry.type]}/${entry.slug}`
}

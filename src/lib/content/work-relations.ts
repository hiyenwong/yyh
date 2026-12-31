import type { Locale } from '../../i18n/locale'
import type { ArchiveEntry } from './types'

export type RelationRef = number | { id: number; _status?: string | null; slug?: string | null }
export type RelationList = RelationRef[] | null | undefined

export interface PublishedDocRef {
  id: number
  slug: string
  _status?: string | null
}

export interface RelatedLinkItem {
  slug: string
  title: string
  label: string
  href: string
  year: number | null
}

function refId(value: RelationRef): number {
  return typeof value === 'number' ? value : value.id
}

function isPublishedDoc(doc: { _status?: string | null }): boolean {
  return doc._status === 'published'
}

function joinNonEmpty(parts: (string | null | undefined)[], locale: Locale): string {
  const separator = locale === 'zh' ? '，' : ', '
  return parts.map((part) => part?.trim() ?? '').filter(Boolean).join(separator)
}

export function extractFourDigitYear(raw?: string | null): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  const match = trimmed.match(/^(\d{4})(?:$|[-/T\s])/)
  if (!match) return undefined
  return Number(match[1]) > 0 ? match[1] : undefined
}

export function formatRelatedExhibitionLabel(
  entry: Pick<ArchiveEntry, 'title' | 'venue' | 'city' | 'country' | 'date'>,
  locale: Locale,
): string {
  return joinNonEmpty([
    entry.title,
    entry.venue,
    entry.city,
    entry.country,
    extractFourDigitYear(entry.date),
  ], locale)
}

export function formatRelatedPublicationLabel(
  entry: Pick<ArchiveEntry, 'title' | 'publisher' | 'publicationPlace' | 'date'>,
  locale: Locale,
): string {
  return joinNonEmpty([
    entry.title,
    entry.publisher,
    entry.publicationPlace,
    extractFourDigitYear(entry.date),
  ], locale)
}

export function compareRelatedEntries(
  left: Pick<ArchiveEntry, 'title' | 'date' | 'slug'>,
  right: Pick<ArchiveEntry, 'title' | 'date' | 'slug'>,
  locale: Locale,
): number {
  const leftYearStr = extractFourDigitYear(left.date)
  const rightYearStr = extractFourDigitYear(right.date)
  const leftYear = leftYearStr ? Number(leftYearStr) : null
  const rightYear = rightYearStr ? Number(rightYearStr) : null
  if (leftYear !== rightYear) {
    if (leftYear === null) return 1
    if (rightYear === null) return -1
    return rightYear - leftYear
  }
  return left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug)
}

// Unions optional forward relation references with reverse links from already-published
// current-locale documents, filtering strictly to published targets and deduplicating by id/slug.
export function collectPublishedRelationSlugs(
  publishedTargets: PublishedDocRef[],
  forwardRefs: RelationList,
  reverseTargets: (PublishedDocRef & { refs: RelationList })[],
  ownerId: number,
): string[] {
  const publishedById = new Map<number, string>()
  for (const target of publishedTargets) {
    if (isPublishedDoc(target) && target.slug) publishedById.set(target.id, target.slug)
  }
  const seenIds = new Set<number>()
  const seenSlugs = new Set<string>()
  const result: string[] = []
  const addById = (id: number) => {
    if (seenIds.has(id)) return
    const slug = publishedById.get(id)
    if (!slug || seenSlugs.has(slug)) return
    seenIds.add(id)
    seenSlugs.add(slug)
    result.push(slug)
  }
  for (const ref of forwardRefs ?? []) {
    if (typeof ref !== 'number' && ref._status != null && ref._status !== 'published') continue
    addById(refId(ref))
  }
  for (const candidate of reverseTargets) {
    if (!isPublishedDoc(candidate)) continue
    if ((candidate.refs ?? []).some((ref) => refId(ref) === ownerId)) {
      addById(candidate.id)
    }
  }
  return result
}

export function relatedLinksForWork(
  entries: ArchiveEntry[],
  work: ArchiveEntry,
  locale: Locale,
): { exhibitions: RelatedLinkItem[]; publications: RelatedLinkItem[] } {
  const resolve = (
    kind: 'exhibition' | 'publication',
    forwardSlugs: string[] | undefined,
    format: (entry: ArchiveEntry, locale: Locale) => string,
  ): RelatedLinkItem[] => {
    const bySlug = new Map<string, ArchiveEntry>()
    const matched = new Map<string, ArchiveEntry>()
    for (const entry of entries) {
      if (entry.type !== kind) continue
      bySlug.set(entry.slug, entry)
      if ((entry.related ?? []).includes(work.slug)) {
        matched.set(entry.slug, entry)
      }
    }
    for (const slug of forwardSlugs ?? []) {
      const target = bySlug.get(slug)
      if (target) matched.set(target.slug, target)
    }
    const route = kind === 'exhibition' ? 'exhibitions' : 'publications'
    return [...matched.values()]
      .sort((left, right) => compareRelatedEntries(left, right, locale))
      .map((entry) => {
        const yearStr = extractFourDigitYear(entry.date)
        return {
          slug: entry.slug,
          title: entry.title,
          label: format(entry, locale),
          href: `/${locale}/${route}/${entry.slug}`,
          year: yearStr ? Number(yearStr) : null,
        }
      })
  }

  return {
    exhibitions: resolve('exhibition', work.relatedExhibitions, formatRelatedExhibitionLabel),
    publications: resolve('publication', work.relatedPublications, formatRelatedPublicationLabel),
  }
}

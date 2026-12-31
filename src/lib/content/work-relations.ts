import type { Locale } from '../../i18n/locale'
import type { ArchiveEntry, RelatedExhibition, RelatedPublication } from './types'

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

// Prefer item.year when supplied (PR #41 frozen contract); fall back to the 4-digit year of startDate/publishedAt.
export function resolveRelatedYear(year?: string | null, fallbackDate?: string | null): string | undefined {
  return extractFourDigitYear(year) ?? extractFourDigitYear(fallbackDate)
}

export function formatRelatedExhibitionLabel(item: RelatedExhibition, locale: Locale): string {
  return joinNonEmpty([
    item.title,
    item.venue,
    item.city,
    item.country,
    resolveRelatedYear(item.year, item.startDate),
  ], locale)
}

export function formatRelatedPublicationLabel(item: RelatedPublication, locale: Locale): string {
  return joinNonEmpty([
    item.title,
    item.publisher,
    item.place,
    resolveRelatedYear(item.year, item.publishedAt),
  ], locale)
}

function compareByYearTitleSlug(
  left: { slug: string; title: string; year?: string },
  leftFallbackDate: string | undefined,
  right: { slug: string; title: string; year?: string },
  rightFallbackDate: string | undefined,
  locale: Locale,
): number {
  const leftYearStr = resolveRelatedYear(left.year, leftFallbackDate)
  const rightYearStr = resolveRelatedYear(right.year, rightFallbackDate)
  const leftYear = leftYearStr ? Number(leftYearStr) : null
  const rightYear = rightYearStr ? Number(rightYearStr) : null
  if (leftYear !== rightYear) {
    if (leftYear === null) return 1
    if (rightYear === null) return -1
    return rightYear - leftYear
  }
  return left.title.localeCompare(right.title, locale) || left.slug.localeCompare(right.slug)
}

export function compareRelatedExhibitions(left: RelatedExhibition, right: RelatedExhibition, locale: Locale): number {
  return compareByYearTitleSlug(left, left.startDate, right, right.startDate, locale)
}

export function compareRelatedPublications(left: RelatedPublication, right: RelatedPublication, locale: Locale): number {
  return compareByYearTitleSlug(left, left.publishedAt, right, right.publishedAt, locale)
}

// Temporary HIY-118 fallback helper until PR #41 merges into main: unions optional forward relation refs
// with reverse links from published current-locale documents, filtering strictly to _status === 'published'
// and deduplicating by id and slug.
export function collectPublishedRelatedDocs<T extends PublishedDocRef>(
  publishedTargets: T[],
  forwardRefs: RelationList,
  reverseTargets: (PublishedDocRef & { refs: RelationList })[],
  ownerId: number,
): T[] {
  const publishedById = new Map<number, T>()
  for (const target of publishedTargets) {
    if (isPublishedDoc(target) && target.slug) publishedById.set(target.id, target)
  }
  const seenIds = new Set<number>()
  const seenSlugs = new Set<string>()
  const result: T[] = []
  const addById = (id: number) => {
    if (seenIds.has(id)) return
    const target = publishedById.get(id)
    if (!target || seenSlugs.has(target.slug)) return
    seenIds.add(id)
    seenSlugs.add(target.slug)
    result.push(target)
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

export function collectPublishedRelationSlugs(
  publishedTargets: PublishedDocRef[],
  forwardRefs: RelationList,
  reverseTargets: (PublishedDocRef & { refs: RelationList })[],
  ownerId: number,
): string[] {
  return collectPublishedRelatedDocs(publishedTargets, forwardRefs, reverseTargets, ownerId).map(({ slug }) => slug)
}

export function relatedLinksForWork(
  work: Pick<ArchiveEntry, 'relatedExhibitions' | 'relatedPublications'>,
  locale: Locale,
): { exhibitions: RelatedLinkItem[]; publications: RelatedLinkItem[] } {
  const dedupeBySlug = <T extends { slug: string }>(items: T[] | undefined): T[] => {
    const seen = new Set<string>()
    const unique: T[] = []
    for (const item of items ?? []) {
      if (!item.slug || seen.has(item.slug)) continue
      seen.add(item.slug)
      unique.push(item)
    }
    return unique
  }

  const exhibitions = dedupeBySlug(work.relatedExhibitions)
    .sort((left, right) => compareRelatedExhibitions(left, right, locale))
    .map((item): RelatedLinkItem => {
      const yearStr = resolveRelatedYear(item.year, item.startDate)
      return {
        slug: item.slug,
        title: item.title,
        label: formatRelatedExhibitionLabel(item, locale),
        href: `/${locale}/exhibitions/${item.slug}`,
        year: yearStr ? Number(yearStr) : null,
      }
    })

  const publications = dedupeBySlug(work.relatedPublications)
    .sort((left, right) => compareRelatedPublications(left, right, locale))
    .map((item): RelatedLinkItem => {
      const yearStr = resolveRelatedYear(item.year, item.publishedAt)
      return {
        slug: item.slug,
        title: item.title,
        label: formatRelatedPublicationLabel(item, locale),
        href: `/${locale}/publications/${item.slug}`,
        year: yearStr ? Number(yearStr) : null,
      }
    })

  return { exhibitions, publications }
}

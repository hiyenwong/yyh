import type { Locale } from '../../i18n/locale'

export type DatePrecision = 'year' | 'month' | 'day'

export const datePrecisionLengths: Record<DatePrecision, number> = {
  year: 4,
  month: 7,
  day: 10,
}

export function isDatePrecision(value: unknown): value is DatePrecision {
  return value === 'year' || value === 'month' || value === 'day'
}

const englishMonths = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

export function deriveYear(value: string): number {
  return Number(value.slice(0, 4))
}

export function validDate(value: string, precision: string): boolean {
  if (!isDatePrecision(precision)) return false
  if (value.length !== datePrecisionLengths[precision] || !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value)) return false
  const date = value.length === 4 ? `${value}-01-01` : value.length === 7 ? `${value}-01` : value
  const parsed = new Date(date + 'T00:00:00.000Z')
  return deriveYear(value) > 0 && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date)
}

// Unified precision formatter for Articles and Publications (HIY-53 §8).
// Uses the UTC prefix directly (never browser timezone); legacy null precision is treated as 'day'.
export function formatPublishedAt(
  publishedAt?: string | null,
  precision?: DatePrecision | string | null,
): string | null {
  if (typeof publishedAt !== 'string') return null
  const trimmed = publishedAt.trim()
  if (!trimmed) return null
  const effective: DatePrecision = isDatePrecision(precision) ? precision : 'day'
  const slice = trimmed.slice(0, datePrecisionLengths[effective])
  if (validDate(slice, effective)) return slice
  if (validDate(trimmed, 'year') || validDate(trimmed, 'month') || validDate(trimmed, 'day')) return trimmed
  return null
}

function parseIsoDay(raw?: string | null): { year: number; month: number; day: number } | null {
  const iso = raw?.slice(0, 10)
  if (!iso || !validDate(iso, 'day')) return null
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    day: Number(iso.slice(8, 10)),
  }
}

export function formatExhibitionDates(start?: string | null, end?: string | null, locale: Locale = 'en'): string {
  const startIso = start?.slice(0, 10) ?? ''
  const endIso = end?.slice(0, 10) ?? ''
  if (!startIso && !endIso) return ''
  const s = parseIsoDay(startIso)
  const e = parseIsoDay(endIso)
  if (s && e) {
    if (startIso === endIso) {
      return locale === 'zh'
        ? `${s.year}年${s.month}月${s.day}日`
        : `${englishMonths[s.month - 1]} ${s.day}, ${s.year}`
    }
    if (s.year === e.year) {
      return locale === 'zh'
        ? `${s.year}年${s.month}月${s.day}日 – ${e.month}月${e.day}日`
        : `${englishMonths[s.month - 1]} ${s.day} – ${englishMonths[e.month - 1]} ${e.day}, ${s.year}`
    }
    return locale === 'zh'
      ? `${s.year}年${s.month}月${s.day}日 – ${e.year}年${e.month}月${e.day}日`
      : `${englishMonths[s.month - 1]} ${s.day}, ${s.year} – ${englishMonths[e.month - 1]} ${e.day}, ${e.year}`
  }
  if (s && !endIso) {
    return locale === 'zh'
      ? `${s.year}年${s.month}月${s.day}日`
      : `${englishMonths[s.month - 1]} ${s.day}, ${s.year}`
  }
  return [startIso, endIso].filter(Boolean).join(' – ')
}

export function articleByline(author?: string | null, date?: string | null, locale: Locale = 'en'): { label: string; value: string } | null {
  const cleanAuthor = author?.trim() ?? ''
  const year = date?.slice(0, 4).trim() ?? ''
  if (cleanAuthor) {
    return {
      label: locale === 'zh' ? '作者' : 'Author',
      value: year ? `${cleanAuthor}, ${year}` : cleanAuthor,
    }
  }
  if (year) {
    return {
      label: locale === 'zh' ? '年份' : 'Year',
      value: year,
    }
  }
  return null
}

export function formatPublicationDate(raw?: string | null, locale: Locale = 'en'): string {
  const iso = raw?.slice(0, 10) ?? ''
  if (!iso) return ''
  const day = parseIsoDay(iso)
  if (day) {
    return locale === 'zh'
      ? `${day.year}年${day.month}月`
      : `${englishMonths[day.month - 1]} ${day.year}`
  }
  if (/^\d{4}-\d{2}$/.test(iso)) {
    const year = Number(iso.slice(0, 4))
    const month = Number(iso.slice(5, 7))
    if (month >= 1 && month <= 12) {
      return locale === 'zh' ? `${year}年${month}月` : `${englishMonths[month - 1]} ${year}`
    }
  }
  if (/^\d{4}$/.test(iso)) {
    return locale === 'zh' ? `${iso}年` : iso
  }
  return iso
}

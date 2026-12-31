import { datePrecisionLengths, formatPublishedAt, isDatePrecision, validDate, type DatePrecision } from './dates'

export type PublishedAtUi = 'en' | 'zh'

export const PUBLISHED_AT_PRECISIONS: readonly DatePrecision[] = ['year', 'month', 'day']

export const PUBLISHED_AT_PLACEHOLDERS: Record<DatePrecision, string> = {
  year: 'YYYY',
  month: 'YYYY-MM',
  day: 'YYYY-MM-DD',
}

export type PublishedAtCopy = {
  label: string
  shared: string
  precision: string
  year: string
  month: string
  day: string
  value: string
  clear: string
  eg: Record<DatePrecision, string>
  empty: string
  shows: (v: string) => string
  jan1: (v: string) => string
  cut: (v: string, full: string) => string
  fill: Record<'month' | 'day', string>
  cleared: (v: string) => string
  undo: string
  long: Record<'year' | 'month', string>
  short: Record<'month' | 'day', string>
  none: Record<DatePrecision, string>
  format: Record<DatePrecision, string>
  failed: string
  readonly: Record<DatePrecision, string>
  unset: string
}

// Exact bilingual copy table ported from HIY-53 design spec (date-field.js T).
export const PUBLISHED_AT_COPY: Record<PublishedAtUi, PublishedAtCopy> = {
  zh: {
    label: '发布日期',
    shared: '中文和英文页面共用',
    precision: '日期精度',
    year: '年',
    month: '年月',
    day: '完整日期',
    value: '日期',
    clear: '清除',
    eg: {
      year: '例如 2004',
      month: '例如 2004-06，也可以输入 200406',
      day: '例如 2004-06-18，也可以输入 20040618',
    },
    empty: '可以留空。留空时，年表把它归入“日期未录”。',
    shows: (v) => `发布后，年表和搜索结果显示为 ${v}`,
    jan1: (v) => `现在按完整日期保存，发布后网站显示 ${v}。如果只知道年份，请改选“年”。`,
    cut: (v, full) => `保存后只保留 ${v}，原来的 ${full} 会被替换。保存前改回原来的精度，可以恢复。`,
    fill: {
      month: '请补上月份。不知道月份，就改回“年”。',
      day: '请补上缺少的月或日。不知道，就改回“年”或“年月”。',
    },
    cleared: (v) => `已清除 ${v}，保存后生效。`,
    undo: '恢复',
    long: {
      year: '精度是“年”，只填 4 位年份，例如 2004。',
      month: '精度是“年月”，只填到月份，例如 2004-06。',
    },
    short: {
      month: '还缺月份，例如 2004-06。不知道月份，就改选“年”。',
      day: '还缺月或日，例如 2004-06-18。不知道，就改选“年”或“年月”。',
    },
    none: {
      year: '年份不对，请检查。',
      month: '没有这个月份，月份是 01 到 12。',
      day: '没有这个日期，请检查月和日。',
    },
    format: {
      year: '请填 4 位年份，例如 2004。',
      month: '请填年份和月份，例如 2004-06。',
      day: '请填年、月、日，例如 2004-06-18。',
    },
    failed: '这次没有保存，页面上的修改还在。请重试。',
    readonly: { year: '精确到年', month: '精确到月', day: '完整日期' },
    unset: '未填写',
  },
  en: {
    label: 'Published At',
    shared: 'Shared by the Chinese and English pages',
    precision: 'Date precision',
    year: 'Year',
    month: 'Year and month',
    day: 'Full date',
    value: 'Date',
    clear: 'Clear',
    eg: {
      year: 'For example 2004',
      month: 'For example 2004-06. You can also type 200406',
      day: 'For example 2004-06-18. You can also type 20040618',
    },
    empty: 'Optional. Without a date, the timeline lists this under “Undated”.',
    shows: (v) => `Once published, the timeline and search results show ${v}`,
    jan1: (v) => `This is saved as a full date, so the website shows ${v} once published. If only the year is known, choose “Year”.`,
    cut: (v, full) => `Saving keeps only ${v} and replaces ${full}. Choose the earlier precision before saving to get it back.`,
    fill: {
      month: 'Add the month. If it is not known, go back to “Year”.',
      day: 'Add the missing month or day. If it is not known, go back to “Year” or “Year and month”.',
    },
    cleared: (v) => `${v} is cleared. This takes effect when you save.`,
    undo: 'Restore',
    long: {
      year: 'The precision is “Year”. Enter four digits only, for example 2004.',
      month: 'The precision is “Year and month”. Stop at the month, for example 2004-06.',
    },
    short: {
      month: 'The month is missing, for example 2004-06. If it is not known, choose “Year”.',
      day: 'The month or day is missing, for example 2004-06-18. If it is not known, choose “Year” or “Year and month”.',
    },
    none: {
      year: 'This year is not valid. Check it.',
      month: 'This month does not exist. Months run from 01 to 12.',
      day: 'This date does not exist. Check the month and day.',
    },
    format: {
      year: 'Enter a four-digit year, for example 2004.',
      month: 'Enter a year and month, for example 2004-06.',
      day: 'Enter a year, month and day, for example 2004-06-18.',
    },
    failed: 'This was not saved. Your changes are still on this page. Try again.',
    readonly: { year: 'Year only', month: 'Year and month', day: 'Full date' },
    unset: 'Not set',
  },
}

export function copyForUi(language: string): PublishedAtCopy {
  return PUBLISHED_AT_COPY[language === 'zh' ? 'zh' : 'en']
}

// "2004年6月", "2004/6", "2004.6", "200406" and full-width digits all become "2004-06".
export function normalizeDateInput(raw: string): string {
  const text = raw.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  const compact = /^(\d{4})(\d{2})(\d{2})?$/.exec(text)
  const parts = compact
    ? compact.slice(1).filter(Boolean)
    : text.replace(/[年月./／。．－—–]/g, '-').replace(/[日号]$/, '').replace(/-$/, '').split('-').map((p) => p.trim())
  if (!/^\d{4}$/.test(parts[0]) || parts.length > 3 || parts.slice(1).some((p) => !/^\d{1,2}$/.test(p))) return text
  return parts.map((p, i) => (i ? p.padStart(2, '0') : p)).join('-')
}

// Same rule as validDate() in src/lib/content/dates.ts across all three precisions.
export function realDate(value: string): boolean {
  return validDate(value, 'year') || validDate(value, 'month') || validDate(value, 'day')
}

export function dateError(value: string, precision: DatePrecision, language: string): string {
  if (!value) return ''
  const t = copyForUi(language)
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) return t.format[precision]
  if (value.length > datePrecisionLengths[precision]) {
    return precision === 'year' ? t.long.year : t.long.month
  }
  if (!realDate(value)) return t.none[precision]
  if (value.length < datePrecisionLengths[precision]) {
    return precision === 'month' ? t.short.month : t.short.day
  }
  return ''
}

export function toUtcTimestamp(value: string): string {
  const suffix = value.length === 4 ? '-01-01' : value.length === 7 ? '-01' : ''
  return `${value}${suffix}T00:00:00.000Z`
}

export type StoredPublishedAt = {
  publishedAt: string | null
  publishedAtPrecision: DatePrecision | null
}

// What the form holds: a UTC midnight timestamp when valid, the typed text when not,
// so a wrong date is refused by the server and never silently dropped.
export function storedPublishedAt(value: string, precision: DatePrecision, language: string): StoredPublishedAt {
  if (!value) return { publishedAt: null, publishedAtPrecision: null }
  const ok = !dateError(value, precision, language)
  return {
    publishedAt: ok ? toUtcTimestamp(value) : value,
    publishedAtPrecision: precision,
  }
}

export function shownPublishedAt(publishedAt: unknown, precision: unknown): string {
  if (typeof publishedAt !== 'string') return ''
  return formatPublishedAt(publishedAt, typeof precision === 'string' ? precision : null) ?? ''
}

export function formatReadOnlyPublishedAt(publishedAt: unknown, precision: unknown, language: string): string {
  const t = copyForUi(language)
  const display = shownPublishedAt(publishedAt, precision)
  if (!display) return t.unset
  const effective: DatePrecision = isDatePrecision(precision) ? precision : 'day'
  return language === 'zh'
    ? `${display}（${t.readonly[effective]}）`
    : `${display} (${t.readonly[effective]})`
}

const UTC_Z_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/

export type ServerDateParseResult =
  | { ok: true; value: string; utcDate: string }
  | { ok: false; message: string }

// Server-side strict parser (§7.5): accepts ONLY (a) Z-suffixed ISO timestamp matching precision
// (year -> Jan 1, month -> day 1) or (b) plain date matching exact precision length (YYYY / YYYY-MM / YYYY-MM-DD).
export function parseServerPublishedAt(
  rawDate: unknown,
  precision: DatePrecision,
  language: string,
): ServerDateParseResult {
  const t = copyForUi(language)
  let raw: string
  if (rawDate instanceof Date) {
    if (Number.isNaN(rawDate.getTime())) return { ok: false, message: t.format[precision] }
    raw = rawDate.toISOString()
  } else if (typeof rawDate === 'string') {
    raw = rawDate.trim()
  } else {
    return { ok: false, message: t.format[precision] }
  }

  const zMatch = UTC_Z_TIMESTAMP.exec(raw)
  if (zMatch) {
    const [, datePart, hh, mm, ss] = zMatch
    const hour = Number(hh)
    const minute = Number(mm)
    const second = Number(ss)
    if (!validDate(datePart, 'day') || hour > 23 || minute > 59 || second > 59) {
      return { ok: false, message: t.none[precision] }
    }
    const parsed = new Date(raw)
    if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(datePart)) {
      return { ok: false, message: t.none[precision] }
    }
    if (precision === 'year' && datePart.slice(5) !== '01-01') {
      return { ok: false, message: t.long.year }
    }
    if (precision === 'month' && datePart.slice(8) !== '01') {
      return { ok: false, message: t.long.month }
    }
    return { ok: true, value: parsed.toISOString(), utcDate: datePart }
  }

  // Reject anything that is not a strict plain date matching the selected precision length.
  const err = dateError(raw, precision, language)
  if (err) return { ok: false, message: err }
  const normalized = toUtcTimestamp(raw)
  return { ok: true, value: normalized, utcDate: normalized.slice(0, 10) }
}

import { describe, expect, it } from 'vitest'
import { formatPublishedAt, isDatePrecision } from '../../src/lib/content/dates'
import {
  dateError,
  formatReadOnlyPublishedAt,
  normalizeDateInput,
  parseServerPublishedAt,
  realDate,
  shownPublishedAt,
  storedPublishedAt,
  toUtcTimestamp,
} from '../../src/lib/content/published-at'

describe('formatPublishedAt and precision guards', () => {
  it('recognizes only year, month, day precisions', () => {
    expect(isDatePrecision('year')).toBe(true)
    expect(isDatePrecision('month')).toBe(true)
    expect(isDatePrecision('day')).toBe(true)
    expect(isDatePrecision(null)).toBe(false)
    expect(isDatePrecision('')).toBe(false)
    expect(isDatePrecision('century')).toBe(false)
  })

  it('formats UTC dates by precision without leaking 01-01 or local timezone drift', () => {
    expect(formatPublishedAt('2004-01-01T00:00:00.000Z', 'year')).toBe('2004')
    expect(formatPublishedAt('2004-06-01T00:00:00.000Z', 'month')).toBe('2004-06')
    expect(formatPublishedAt('2004-06-18T00:00:00.000Z', 'day')).toBe('2004-06-18')
    // Legacy null/undefined precision is treated as full date (including 12:00Z timestamps).
    expect(formatPublishedAt('2004-06-18T12:00:00.000Z', null)).toBe('2004-06-18')
    expect(formatPublishedAt('2004-06-18T12:00:00.000Z', undefined)).toBe('2004-06-18')
    expect(formatPublishedAt('2004', 'year')).toBe('2004')
    expect(formatPublishedAt('2004-06', 'month')).toBe('2004-06')
    expect(formatPublishedAt(null, 'year')).toBeNull()
    expect(formatPublishedAt('', 'day')).toBeNull()
    expect(formatPublishedAt('not-a-date', 'day')).toBeNull()
  })
})

describe('normalizeDateInput and client helpers', () => {
  it('normalizes separators, Chinese characters, compact digits, and full-width numerals', () => {
    expect(normalizeDateInput('2004-06')).toBe('2004-06')
    expect(normalizeDateInput('2004/6')).toBe('2004-06')
    expect(normalizeDateInput('2004.6')).toBe('2004-06')
    expect(normalizeDateInput('2004年6月')).toBe('2004-06')
    expect(normalizeDateInput('2004年6月18日')).toBe('2004-06-18')
    expect(normalizeDateInput('2004年6月18号')).toBe('2004-06-18')
    expect(normalizeDateInput('2004年')).toBe('2004')
    expect(normalizeDateInput('200406')).toBe('2004-06')
    expect(normalizeDateInput('20040618')).toBe('2004-06-18')
    expect(normalizeDateInput('２００４／６')).toBe('2004-06')
    expect(normalizeDateInput('２００４。６。８')).toBe('2004-06-08')
    // Non-date strings stay untouched (trimmed/half-width) so validation catches them.
    expect(normalizeDateInput('  abc  ')).toBe('abc')
    expect(normalizeDateInput('20040')).toBe('20040')
  })

  it('validates real dates and produces bilingual errors matching date-field.js T', () => {
    expect(realDate('2004')).toBe(true)
    expect(realDate('2004-06')).toBe(true)
    expect(realDate('2004-02-29')).toBe(true)
    expect(realDate('2004-02-30')).toBe(false)
    expect(realDate('2016-13')).toBe(false)
    expect(realDate('0000')).toBe(false)

    expect(dateError('', 'day', 'en')).toBe('')
    expect(dateError('2004', 'year', 'en')).toBe('')
    expect(dateError('2004-01-01', 'year', 'zh')).toContain('精度是“年”')
    expect(dateError('2004-06-01', 'month', 'en')).toContain('“Year and month”')
    expect(dateError('2004', 'day', 'zh')).toContain('还缺月或日')
    expect(dateError('2004', 'month', 'en')).toContain('month is missing')
    expect(dateError('2016-13', 'month', 'zh')).toContain('没有这个月份')
    expect(dateError('2004-02-30', 'day', 'en')).toContain('does not exist')
    expect(dateError('bad', 'year', 'en')).toContain('four-digit year')
  })

  it('builds form storage values preserving raw invalid input for server rejection', () => {
    expect(toUtcTimestamp('2004')).toBe('2004-01-01T00:00:00.000Z')
    expect(toUtcTimestamp('2004-06')).toBe('2004-06-01T00:00:00.000Z')
    expect(toUtcTimestamp('2004-06-18')).toBe('2004-06-18T00:00:00.000Z')

    expect(storedPublishedAt('', 'year', 'en')).toEqual({ publishedAt: null, publishedAtPrecision: null })
    expect(storedPublishedAt('2004', 'year', 'en')).toEqual({ publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' })
    expect(storedPublishedAt('2004-02-30', 'day', 'en')).toEqual({ publishedAt: '2004-02-30', publishedAtPrecision: 'day' })
    expect(shownPublishedAt('2004-01-01T00:00:00.000Z', 'year')).toBe('2004')
    expect(shownPublishedAt(null, 'year')).toBe('')
  })

  it('formats HIY-48 read-only display strings in Chinese and English', () => {
    expect(formatReadOnlyPublishedAt('2004-01-01T00:00:00.000Z', 'year', 'zh')).toBe('2004（精确到年）')
    expect(formatReadOnlyPublishedAt('2004-06-01T00:00:00.000Z', 'month', 'zh')).toBe('2004-06（精确到月）')
    expect(formatReadOnlyPublishedAt('2004-06-18T12:00:00.000Z', null, 'zh')).toBe('2004-06-18（完整日期）')
    expect(formatReadOnlyPublishedAt(null, null, 'zh')).toBe('未填写')

    expect(formatReadOnlyPublishedAt('2004-01-01T00:00:00.000Z', 'year', 'en')).toBe('2004 (Year only)')
    expect(formatReadOnlyPublishedAt('2004-06-01T00:00:00.000Z', 'month', 'en')).toBe('2004-06 (Year and month)')
    expect(formatReadOnlyPublishedAt('2004-06-18T12:00:00.000Z', null, 'en')).toBe('2004-06-18 (Full date)')
    expect(formatReadOnlyPublishedAt(null, null, 'en')).toBe('Not set')
  })
})

describe('parseServerPublishedAt strict §7.5 rules', () => {
  it('accepts Z-suffixed ISO timestamps and exact-length plain dates matching precision', () => {
    expect(parseServerPublishedAt('2004', 'year', 'en')).toEqual({ ok: true, value: '2004-01-01T00:00:00.000Z', utcDate: '2004-01-01' })
    expect(parseServerPublishedAt('2004-06', 'month', 'en')).toEqual({ ok: true, value: '2004-06-01T00:00:00.000Z', utcDate: '2004-06-01' })
    expect(parseServerPublishedAt('2004-06-18', 'day', 'en')).toEqual({ ok: true, value: '2004-06-18T00:00:00.000Z', utcDate: '2004-06-18' })
    expect(parseServerPublishedAt('2004-01-01T00:00:00.000Z', 'year', 'en')).toEqual({ ok: true, value: '2004-01-01T00:00:00.000Z', utcDate: '2004-01-01' })
    expect(parseServerPublishedAt('2004-06-01T00:00:00.000Z', 'month', 'en')).toEqual({ ok: true, value: '2004-06-01T00:00:00.000Z', utcDate: '2004-06-01' })
    expect(parseServerPublishedAt('2004-06-18T12:00:00.000Z', 'day', 'en')).toEqual({ ok: true, value: '2004-06-18T12:00:00.000Z', utcDate: '2004-06-18' })
    expect(parseServerPublishedAt(new Date('2004-06-18T00:00:00.000Z'), 'day', 'en')).toEqual({ ok: true, value: '2004-06-18T00:00:00.000Z', utcDate: '2004-06-18' })
  })

  it('rejects timezone offsets, nonexistent dates, and mismatched precisions', () => {
    expect(parseServerPublishedAt('2004-06-18T00:00:00+08:00', 'day', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004-06-18T00:00:00-05:00', 'day', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004-06-18T00:00:00', 'day', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004-02-30', 'day', 'zh').ok).toBe(false)
    expect(parseServerPublishedAt('2004-02-30T00:00:00.000Z', 'day', 'zh').ok).toBe(false)
    expect(parseServerPublishedAt('2016-13', 'month', 'zh').ok).toBe(false)
    expect(parseServerPublishedAt('2004-01-01', 'year', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004-06-01', 'month', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004', 'day', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004-06-01T00:00:00.000Z', 'year', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004-06-18T00:00:00.000Z', 'month', 'en').ok).toBe(false)
    expect(parseServerPublishedAt('2004-06-18T25:00:00.000Z', 'day', 'en').ok).toBe(false)
    expect(parseServerPublishedAt(new Date('invalid'), 'day', 'en').ok).toBe(false)
    expect(parseServerPublishedAt(12345, 'year', 'en').ok).toBe(false)
  })
})

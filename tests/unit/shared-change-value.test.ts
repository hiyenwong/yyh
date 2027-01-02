import { describe, expect, it, vi } from 'vitest'
import { sharedChangeRows, sharedValueText } from '../../src/components/admin/shared-change-value'
import type { LanguageStatus } from '../../src/lib/content/languages'

vi.mock('../../src/components/admin/LanguageStatus', () => ({
  languageName: (ui: string, language: string) =>
    language === 'zh' ? (ui === 'zh' ? '中文' : 'Chinese') : (ui === 'zh' ? '英文' : 'English'),
}))

const { SharedChanges } = await import('../../src/components/admin/SharedChanges')

const options = [{ value: 'month', label: { en: 'Month', zh: '精确到月' } }]
const precisionOptions = [
  { value: 'year', label: { en: 'Year', zh: '精确到年' } },
  { value: 'month', label: { en: 'Year and month', zh: '精确到月' } },
  { value: 'day', label: { en: 'Full date', zh: '完整日期' } },
]
const text = (ui: string, kind: 'value' | 'date' | 'select' | 'name', value: unknown) =>
  sharedValueText(ui, { kind, ...(kind === 'select' && { options }) }, value, 'Not set')

const publishedAtChange = { path: 'publishedAt', label: { en: 'Published At', zh: '发布日期' }, kind: 'date' as const }
const precisionChange = {
  path: 'publishedAtPrecision',
  label: { en: 'Date Precision', zh: '日期精度' },
  kind: 'select' as const,
  options: precisionOptions,
}

describe('sharedValueText', () => {
  it('shows text and numbers as they are and only truly empty values as not set', () => {
    expect(text('en', 'value', 'YYH-77')).toBe('YYH-77')
    expect(text('en', 'value', 0)).toBe('0')
    expect(text('en', 'value', false)).toBe('false')
    expect(text('en', 'value', null)).toBe('Not set')
    expect(text('en', 'value', '')).toBe('Not set')
  })

  it('gives no value for images, relations, lists and other objects, so only the field name shows', () => {
    expect(text('en', 'name', [{ id: 1 }])).toBeNull()
    expect(text('zh', 'name', { id: 3, filename: 'a.png' })).toBeNull()
    expect(text('en', 'name', [])).toBe('Not set')
    expect(text('en', 'name', null)).toBe('Not set')
  })

  it('writes a date the way the page does', () => {
    expect(text('en', 'date', '2024-03-05T12:00:00.000Z')).toBe('03/05/2024')
    expect(text('en', 'date', null)).toBe('Not set')
  })

  it('names an option in the language of the page, and keeps an unknown value as it is', () => {
    expect(text('en', 'select', 'month')).toBe('Month')
    expect(text('zh', 'select', 'month')).toBe('精确到月')
    expect(text('en', 'select', 'other')).toBe('other')
  })
})

describe('sharedChangeRows (HIY-53 publishedAt UTC merge & single row)', () => {
  it('merges publishedAt and publishedAtPrecision into one UTC row when only publishedAt, only precision, or both change', () => {
    // (a) Only publishedAt changed (year 2004 -> year 2005).
    expect(sharedChangeRows('en', {
      sharedChanges: [publishedAtChange],
      shared: { publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' },
      draft: { publishedAt: '2005-01-01T00:00:00.000Z', publishedAtPrecision: 'year' },
    }, 'Not set')).toEqual([
      { key: 'publishedAt', label: 'Published At', before: '2004', after: '2005' },
    ])

    // (b) Only publishedAtPrecision changed (State 06: 2004-01-01 null -> year 2004).
    expect(sharedChangeRows('zh', {
      sharedChanges: [precisionChange],
      shared: { publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: null },
      draft: { publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' },
    }, '未填写')).toEqual([
      { key: 'publishedAt', label: '发布日期', before: '2004-01-01', after: '2004' },
    ])

    // (c) Both publishedAt and publishedAtPrecision changed (legacy 2004-06-18 -> year 2004).
    expect(sharedChangeRows('en', {
      sharedChanges: [publishedAtChange, precisionChange],
      shared: { publishedAt: '2004-06-18T12:00:00.000Z', publishedAtPrecision: null },
      draft: { publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' },
    }, 'Not set')).toEqual([
      { key: 'publishedAt', label: 'Published At', before: '2004-06-18', after: '2004' },
    ])
  })

  it('preserves first-occurrence ordering relative to other shared fields', () => {
    const isbn = { path: 'isbn', label: { en: 'ISBN', zh: 'ISBN' }, kind: 'value' as const }
    const cover = { path: 'cover', label: { en: 'Cover', zh: '封面' }, kind: 'name' as const }
    const rows = sharedChangeRows('en', {
      sharedChanges: [isbn, publishedAtChange, cover, precisionChange],
      shared: { isbn: '111', publishedAt: '2004-06-18T00:00:00.000Z', publishedAtPrecision: 'day', cover: 1 },
      draft: { isbn: '222', publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year', cover: 2 },
    }, 'Not set')
    expect(rows).toEqual([
      { key: 'isbn', label: 'ISBN', before: '111', after: '222' },
      { key: 'publishedAt', label: 'Published At', before: '2004-06-18', after: '2004' },
      { key: 'cover', label: 'Cover', before: null, after: null },
    ])
  })

  it('formats cleared month/year dates with UTC truncation and zero timezone drift', () => {
    // Clearing 2016-06 (2016-06-01T00:00:00.000Z) must never shift to 05/31/2016 or leak 06/01/2016.
    const status: Pick<LanguageStatus, 'sharedChanges' | 'shared' | 'draft'> = {
      sharedChanges: [publishedAtChange, precisionChange],
      shared: { publishedAt: '2016-06-01T00:00:00.000Z', publishedAtPrecision: 'month' },
      draft: { publishedAt: null, publishedAtPrecision: null },
    }
    expect(sharedChangeRows('zh', status, '未填写')).toEqual([
      { key: 'publishedAt', label: '发布日期', before: '2016-06', after: '未填写' },
    ])
    expect(sharedChangeRows('en', status, 'Not set')).toEqual([
      { key: 'publishedAt', label: 'Published At', before: '2016-06', after: 'Not set' },
    ])
  })

  it('omits the merged row when before and after display identically and hides SharedChanges with no empty ul', () => {
    const status: LanguageStatus = {
      baseLocale: 'zh',
      needsReview: false,
      publishedOnce: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
      sharedChanges: [publishedAtChange, precisionChange],
      shared: { publishedAt: '2004-06-18T12:00:00.000Z', publishedAtPrecision: null },
      draft: { publishedAt: '2004-06-18T00:00:00.000Z', publishedAtPrecision: 'day' },
      languages: {
        zh: { isPublished: true, hasChanges: true, missing: [] },
        en: { isPublished: true, hasChanges: true, missing: [] },
      },
    }
    expect(sharedChangeRows('en', status, 'Not set')).toEqual([])
    const element = SharedChanges({ ui: 'en', status, chosen: { zh: true, en: true } })
    expect(element.props.role).toBe('status')
    expect(element.props.children).toBe(false)
  })

  it('leaves Exhibitions.startDate/endDate and Artworks.datePrecision completely unchanged', () => {
    const rows = sharedChangeRows('en', {
      sharedChanges: [
        { path: 'startDate', label: { en: 'Start Date', zh: '开始日期' }, kind: 'date' },
        { path: 'datePrecision', label: { en: 'Date Precision', zh: '日期精度' }, kind: 'select', options },
      ],
      shared: { startDate: '2073-01-01T12:00:00.000Z', datePrecision: 'year' },
      draft: { startDate: '2073-02-03T12:00:00.000Z', datePrecision: 'month' },
    }, 'Not set')
    expect(rows).toEqual([
      { key: 'startDate', label: 'Start Date', before: '01/01/2073', after: '02/03/2073' },
      { key: 'datePrecision', label: 'Date Precision', before: 'year', after: 'Month' },
    ])
  })
})

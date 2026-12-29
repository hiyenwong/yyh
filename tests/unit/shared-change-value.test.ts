import { describe, expect, it } from 'vitest'
import { sharedValueText } from '../../src/components/admin/shared-change-value'

const options = [{ value: 'month', label: { en: 'Month', zh: '精确到月' } }]
const text = (ui: string, kind: 'value' | 'date' | 'select' | 'name', value: unknown) =>
  sharedValueText(ui, { kind, ...(kind === 'select' && { options }) }, value, 'Not set')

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

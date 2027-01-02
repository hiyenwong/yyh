import { describe, expect, it } from 'vitest'
import { quoteExcerpt, quoteName, referencedIds, withdrawnMessage } from '../../src/lib/content/withdrawn-quotes'

describe('HIY-128 quote excerpt', () => {
  it('keeps a text of up to 30 characters whole', () => {
    const text = '一'.repeat(30)
    expect(quoteExcerpt(text)).toBe(text)
  })

  it('cuts a longer text to 30 characters including the ellipsis', () => {
    const excerpt = quoteExcerpt('A sorrowful soul’s longing for beauty, this is my painting.')
    expect(excerpt).toBe('A sorrowful soul’s longing fo…')
    expect([...excerpt!]).toHaveLength(30)
  })

  it('counts an emoji as one character and never splits it', () => {
    expect(quoteExcerpt('🎨'.repeat(31))).toBe(`${'🎨'.repeat(29)}…`)
  })

  it('puts line breaks and runs of spaces on one line', () => {
    expect(quoteExcerpt('  first\n\n  second  ')).toBe('first second')
  })

  it('has no excerpt for a missing or blank text', () => {
    expect([quoteExcerpt(undefined), quoteExcerpt(null), quoteExcerpt('  \n ')]).toEqual([undefined, undefined, undefined])
  })
})

describe('HIY-128 quote name', () => {
  const text = { en: 'English words', zh: '中文句子' }

  it('uses the interface language and falls back to the other one', () => {
    expect(quoteName('en', 5, text)).toBe('“English words” (quotes #5)')
    expect(quoteName('zh', 5, text)).toBe('「中文句子」（quotes #5）')
    expect(quoteName('zh', 5, { en: 'Only English', zh: '' })).toBe('「Only English」（quotes #5）')
  })

  it('names a quote with no readable text by its number', () => {
    expect([quoteName('en', 7), quoteName('zh', 7, {})]).toEqual(['quotes #7', 'quotes #7'])
  })
})

describe('HIY-128 save error', () => {
  it('names one quote and both ways out, in each interface language', () => {
    expect(withdrawnMessage('zh', ['「甲」（quotes #5）'])).toBe(
      '金句「甲」（quotes #5）已被撤回，仍被本页引用。请先在下方「语录」字段移除该条，或到「语录」集合重新发布它。')
    expect(withdrawnMessage('en', ['“A” (quotes #5)'])).toBe(
      'Quote “A” (quotes #5) is unpublished but still referenced on this page. Remove it from the Quotes field below, or republish it in the Quotes collection.')
  })

  it('lists several quotes one per line', () => {
    expect(withdrawnMessage('zh', ['「甲」（quotes #5）', 'quotes #7']).split('\n')).toEqual([
      '以下金句已被撤回，仍被本页引用：',
      '「甲」（quotes #5）',
      'quotes #7',
      '请先在下方「语录」字段移除这些条目，或到「语录」集合重新发布它们。',
    ])
    expect(withdrawnMessage('en', ['“A” (quotes #5)', 'quotes #7']).split('\n')).toEqual([
      'These quotes are unpublished but still referenced on this page:',
      '“A” (quotes #5)',
      'quotes #7',
      'Remove them from the Quotes field below, or republish them in the Quotes collection.',
    ])
  })
})

describe('HIY-128 referenced quotes', () => {
  it('returns the ids that the about page holds, once each', () => {
    expect(referencedIds([3, 5, 5, 8], [5, { id: 8 }, 11])).toEqual([5, 8])
    expect(referencedIds([3], undefined)).toEqual([])
  })
})

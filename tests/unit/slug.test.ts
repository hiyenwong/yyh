import { describe, expect, it } from 'vitest'
import { duplicateSlug, generateSlug, isValidSlug, normalizeSlug, resolveSlug } from '../../src/lib/content/slug'

// Returns the given values in turn, so a test can force a collision.
const suffixes = (...values: string[]) => () => values.shift() ?? 'zzzzzzzz'

describe('generateSlug from titles', () => {
  it('prefers the English title over the Chinese one', () => {
    expect(generateSlug({ titleEn: 'Hillside Landscape', titleZh: 'Shanshui 山水' })).toBe('hillside-landscape')
  })

  it('uses the Latin text of the Chinese title when there is no English title', () => {
    expect(generateSlug({ titleZh: '展览 Early Style' })).toBe('early-style')
  })

  it.each([undefined, null, '', '   ', '山水', '2024', '《》——'])('skips an English title without Latin letters: %j', (titleEn) => {
    expect(generateSlug({ titleEn, titleZh: 'Blue' })).toBe('blue')
  })

  it('strips accents and full-width forms', () => {
    expect(generateSlug({ titleEn: 'Éte Ａbstrait' })).toBe('ete-abstrait')
  })

  it('appends -2, then -3, when the address is taken', () => {
    expect(generateSlug({ titleEn: 'Blue', taken: ['blue'] })).toBe('blue-2')
    expect(generateSlug({ titleEn: 'Blue', taken: new Set(['blue', 'blue-2']) })).toBe('blue-3')
  })

  it('takes the first free number', () => {
    expect(generateSlug({ titleEn: 'Blue', taken: ['blue', 'blue-3'] })).toBe('blue-2')
  })
})

describe('generateSlug without Latin letters', () => {
  it.each([1993, '1993', '1993-05', '1993-05-01', '1993-05-01T12:00:00.000Z'])('numbers the record within its year: %j', (date) => {
    expect(generateSlug({ titleZh: '上海出生', date })).toBe('1993-1')
  })

  it('continues after the highest number of the same year, never refilling a gap', () => {
    expect(generateSlug({ date: '1993', taken: ['1993-1', '1993-3', '1994-7', 'blue'] })).toBe('1993-4')
  })

  it('does not read a copy suffix or a copied number as a sequence', () => {
    expect(generateSlug({ date: '1993', taken: ['1993-1', '1993-12345678', '1993-1-ab12cd34'] })).toBe('1993-2')
  })

  it('skips a taken number beyond the four-digit sequence', () => {
    expect(generateSlug({ date: '1993', taken: ['1993-9999', '1993-10000'] })).toBe('1993-10001')
  })

  it.each([undefined, null, '', 'circa 1993', '93', '19930'])('falls back to a random short address without a year: %j', (date) => {
    expect(generateSlug({ titleZh: '无题', date, randomSuffix: suffixes('ab12cd34') })).toBe('ab12cd34')
  })

  it('draws again when the random address is taken', () => {
    expect(generateSlug({ taken: ['aaaaaaaa'], randomSuffix: suffixes('aaaaaaaa', 'bbbbbbbb') })).toBe('bbbbbbbb')
  })

  it('has a usable default random source', () => {
    const first = generateSlug({})
    expect(first).toMatch(/^[0-9a-f]{8}$/)
    expect(generateSlug({})).not.toBe(first)
  })
})

describe('resolveSlug on a new record', () => {
  it('generates one address from both languages', () => {
    expect(resolveSlug({ titleEn: 'Blue', titleZh: '蓝', taken: ['blue'] })).toEqual({ ok: true, slug: 'blue-2' })
  })

  it('accepts a free address typed by hand', () => {
    expect(resolveSlug({ manual: ' my-work ', titleEn: 'Blue' })).toEqual({ ok: true, slug: 'my-work' })
  })

  it('refuses a taken address typed by hand instead of adding a suffix', () => {
    expect(resolveSlug({ manual: 'blue', taken: ['blue'] })).toEqual({ ok: false, error: 'taken' })
  })

  it.each(['Blue', 'a--b', '-a', 'a-', 'a b', '蓝'])('refuses a malformed address typed by hand: %j', (manual) => {
    expect(resolveSlug({ manual })).toEqual({ ok: false, error: 'invalid' })
  })

  it.each([undefined, null, '', '  '])('treats an empty field as not typed: %j', (manual) => {
    expect(resolveSlug({ manual, titleEn: 'Blue' })).toEqual({ ok: true, slug: 'blue' })
  })
})

describe('resolveSlug on a saved record', () => {
  it.each([false, true])('keeps the address when the title changes (published: %s)', (published) => {
    expect(resolveSlug({ current: 'blue', published, titleEn: 'Red' })).toEqual({ ok: true, slug: 'blue' })
  })

  it('keeps an unchanged address without checking it again', () => {
    expect(resolveSlug({ current: 'blue', manual: 'blue', published: true, taken: ['blue'] })).toEqual({ ok: true, slug: 'blue' })
  })

  it('lets a draft take a new free address by hand', () => {
    expect(resolveSlug({ current: 'blue', manual: 'red' })).toEqual({ ok: true, slug: 'red' })
  })

  it('refuses a taken or malformed new address on a draft', () => {
    expect(resolveSlug({ current: 'blue', manual: 'red', taken: ['red'] })).toEqual({ ok: false, error: 'taken' })
    expect(resolveSlug({ current: 'blue', manual: 'Red' })).toEqual({ ok: false, error: 'invalid' })
  })

  it('refuses any change after publication', () => {
    expect(resolveSlug({ current: 'blue', manual: 'red', published: true })).toEqual({ ok: false, error: 'locked' })
  })
})

describe('duplicateSlug', () => {
  it('keeps a random suffix on a copy', () => {
    expect(duplicateSlug('blue', ['blue'], suffixes('ab12cd34'))).toBe('blue-ab12cd34')
  })

  it('draws again when the copy address is taken', () => {
    expect(duplicateSlug('blue', ['blue-aaaaaaaa'], suffixes('aaaaaaaa', 'bbbbbbbb'))).toBe('blue-bbbbbbbb')
  })

  it('gives a copy of a record without an address a valid one', () => {
    expect(duplicateSlug('', [], suffixes('ab12cd34'))).toBe('ab12cd34')
  })

  it('has a usable default random source', () => {
    expect(duplicateSlug('1993-1')).toMatch(/^1993-1-[0-9a-f]{8}$/)
  })
})

describe('existing rules', () => {
  it('accepts every shape of address already in use', () => {
    for (const slug of ['shanghai-1943', 'yu-youhan-paintings-supplement-i', '6f1c2b1e-0d7a-4f0e-9a51-2b7f3c1d9e10', 'blue-ab12cd34']) {
      expect(isValidSlug(slug)).toBe(true)
    }
    expect([undefined, null, '', 5].map(isValidSlug)).toEqual([false, false, false, false])
  })

  it('leaves normalizeSlug as the collections use it today', () => {
    expect(normalizeSlug('  The Artist’s  No. 5 ')).toBe('the-artist-s-no-5')
  })
})

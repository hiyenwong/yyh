import { describe, expect, it, vi } from 'vitest'
import { allowsTermChange, duplicateSlug, generateSlug, isValidSlug, normalizeSlug, resolveSlug } from '../../src/lib/content/slug'

// Addresses of other records: main rows and latest drafts.
const used = (main: string[] = [], latestDrafts: string[] = []) => ({ main, latestDrafts })
const none = used()

// Returns the given values in turn, so a test can force a collision.
const suffixes = (...values: string[]) => () => values.shift() ?? 'zzzzzzzz'

describe('generateSlug from titles', () => {
  it('prefers the English title over the Chinese one', () => {
    expect(generateSlug({ titleEn: 'Hillside Landscape', titleZh: 'Shanshui 山水', taken: none })).toBe('hillside-landscape')
  })

  it('uses the Latin text of the Chinese title when there is no English title', () => {
    expect(generateSlug({ titleZh: '展览 Early Style', taken: none })).toBe('early-style')
  })

  it.each([undefined, null, '', '   ', '山水', '2024', '《》——'])('skips an English title without Latin letters: %j', (titleEn) => {
    expect(generateSlug({ titleEn, titleZh: 'Blue', taken: none })).toBe('blue')
  })

  it('strips accents and full-width forms', () => {
    expect(generateSlug({ titleEn: 'Éte Ａbstrait', taken: none })).toBe('ete-abstrait')
  })

  it.each([
    ['Straße', 'strasse'], ['Æther', 'aether'], ['Œuvre', 'oeuvre'], ['Øre', 'ore'], ['Đà Nẵng', 'da-nang'],
    ['Łódź', 'lodz'], ['Þórr', 'thorr'], ['GROẞ', 'gross'], ['Ǿ Ǣ', 'o-ae'], ['ß', 'ss'],
  ])('transliterates instead of dropping letters: %s', (titleEn, slug) => {
    expect(generateSlug({ titleEn, taken: none })).toBe(slug)
    expect(generateSlug({ titleZh: titleEn, taken: none })).toBe(slug)
  })

  it('appends -2, then -3, when the address is taken', () => {
    expect(generateSlug({ titleEn: 'Blue', taken: used(['blue']) })).toBe('blue-2')
    expect(generateSlug({ titleEn: 'Blue', taken: { main: new Set(['blue']), latestDrafts: new Set(['blue-2']) } })).toBe('blue-3')
  })

  it('takes the first free number', () => {
    expect(generateSlug({ titleEn: 'Blue', taken: used(['blue', 'blue-3']) })).toBe('blue-2')
  })
})

describe('generateSlug without Latin letters', () => {
  it.each([1993, '1993', '1993-05', '1993-05-01', '1993-05-01T12:00:00.000Z'])('numbers the record within its year: %j', (date) => {
    expect(generateSlug({ titleZh: '上海出生', date, taken: none })).toBe('1993-1')
  })

  it('continues after the highest number of the same year, never refilling a gap', () => {
    expect(generateSlug({ date: '1993', taken: used(['1993-1', '1993-3', '1994-7', 'blue']) })).toBe('1993-4')
  })

  it('does not read a copy suffix or a copied number as a sequence', () => {
    expect(generateSlug({ date: '1993', taken: used(['1993-1', '1993-12345678', '1993-1-ab12cd34']) })).toBe('1993-2')
  })

  it('skips a taken number beyond the four-digit sequence', () => {
    expect(generateSlug({ date: '1993', taken: used(['1993-9999', '1993-10000']) })).toBe('1993-10001')
  })

  it.each([undefined, null, '', 'circa 1993', '93', '19930'])('falls back to a random short address without a year: %j', (date) => {
    expect(generateSlug({ titleZh: '无题', date, randomSuffix: suffixes('ab12cd34'), taken: none })).toBe('ab12cd34')
  })

  it('draws again when the random address is taken', () => {
    expect(generateSlug({ taken: used(['aaaaaaaa']), randomSuffix: suffixes('aaaaaaaa', 'bbbbbbbb') })).toBe('bbbbbbbb')
  })

  it('has a usable default random source', () => {
    const first = generateSlug({ taken: none })
    expect(first).toMatch(/^[0-9a-f]{8}$/)
    expect(generateSlug({ taken: none })).not.toBe(first)
  })
})

describe('resolveSlug on a new record', () => {
  it('generates one address from both languages', () => {
    expect(resolveSlug({ titleEn: 'Blue', titleZh: '蓝', taken: used(['blue']) })).toEqual({ ok: true, slug: 'blue-2' })
  })

  it('accepts a free address typed by hand', () => {
    expect(resolveSlug({ manual: ' my-work ', titleEn: 'Blue', taken: none })).toEqual({ ok: true, slug: 'my-work' })
  })

  it('refuses a taken address typed by hand instead of adding a suffix', () => {
    expect(resolveSlug({ manual: 'blue', taken: used(['blue']) })).toEqual({ ok: false, error: 'taken' })
  })

  it.each(['Blue', 'a--b', '-a', 'a-', 'a b', '蓝'])('refuses a malformed address typed by hand: %j', (manual) => {
    expect(resolveSlug({ manual, taken: none })).toEqual({ ok: false, error: 'invalid' })
  })

  it.each([undefined, null, '', '  '])('treats an empty field as not typed: %j', (manual) => {
    expect(resolveSlug({ manual, titleEn: 'Blue', taken: none })).toEqual({ ok: true, slug: 'blue' })
  })
})

describe('resolveSlug on a saved record', () => {
  it.each([false, true])('keeps the address when the title changes (published: %s)', (published) => {
    expect(resolveSlug({ current: 'blue', published, titleEn: 'Red', taken: none })).toEqual({ ok: true, slug: 'blue' })
  })

  it('keeps an unchanged address without checking it again', () => {
    expect(resolveSlug({ current: 'blue', manual: 'blue', published: true, taken: used(['blue']) })).toEqual({ ok: true, slug: 'blue' })
  })

  it('lets a draft take a new free address by hand', () => {
    expect(resolveSlug({ current: 'blue', manual: 'red', taken: none })).toEqual({ ok: true, slug: 'red' })
  })

  it('refuses a taken or malformed new address on a draft', () => {
    expect(resolveSlug({ current: 'blue', manual: 'red', taken: used(['red']) })).toEqual({ ok: false, error: 'taken' })
    expect(resolveSlug({ current: 'blue', manual: 'Red', taken: none })).toEqual({ ok: false, error: 'invalid' })
  })

  it('refuses any change after publication', () => {
    expect(resolveSlug({ current: 'blue', manual: 'red', published: true, taken: none })).toEqual({ ok: false, error: 'locked' })
  })
})

describe('uniqueness across main rows and latest drafts', () => {
  const taken = used(['blue'], ['red', '1993-2'])

  it('numbers past an address that exists only in a draft', () => {
    expect(generateSlug({ titleEn: 'Red', taken })).toBe('red-2')
    expect(generateSlug({ date: 1993, taken })).toBe('1993-3')
  })

  it.each(['blue', 'red'])('refuses a typed address held by either: %s', (manual) => {
    expect(resolveSlug({ manual, taken })).toEqual({ ok: false, error: 'taken' })
  })
})

describe('regenerating on request', () => {
  it('rebuilds the address of a record that was never published', () => {
    expect(resolveSlug({ current: 'blue', regenerate: true, titleEn: 'Red', taken: used(['red']) })).toEqual({ ok: true, slug: 'red-2' })
  })

  it('wins over what is left in the address field', () => {
    expect(resolveSlug({ current: 'blue', manual: 'blue', regenerate: true, titleEn: 'Red', taken: none })).toEqual({ ok: true, slug: 'red' })
  })

  it('is refused after publication', () => {
    expect(resolveSlug({ current: 'blue', regenerate: true, published: true, titleEn: 'Red', taken: none })).toEqual({ ok: false, error: 'locked' })
  })

  it('never happens unasked', () => {
    expect(resolveSlug({ current: 'blue', titleEn: 'Red', taken: none })).toEqual({ ok: true, slug: 'blue' })
  })
})

describe('genre slugs the code refers to', () => {
  const locked = { ok: false, error: 'locked' }

  it.each(['figure', 'abstract', 'landscape'])('refuses a typed change or a regeneration: %s', (current) => {
    expect(resolveSlug({ termKind: 'genre', current, manual: 'other', taken: none })).toEqual(locked)
    expect(resolveSlug({ termKind: 'genre', current, regenerate: true, titleEn: 'Other', taken: none })).toEqual(locked)
  })

  it('keeps the address through an ordinary save', () => {
    expect(resolveSlug({ termKind: 'genre', current: 'figure', manual: 'figure', titleEn: 'People', taken: none })).toEqual({ ok: true, slug: 'figure' })
    expect(resolveSlug({ termKind: 'genre', current: 'figure', titleEn: 'People', taken: none })).toEqual({ ok: true, slug: 'figure' })
  })

  it('leaves other genres, other term kinds and other collections free', () => {
    for (const request of [{ termKind: 'genre', current: 'still-life' }, { termKind: 'medium', current: 'figure' }, { current: 'figure' }]) {
      expect(resolveSlug({ ...request, manual: 'other', taken: none })).toEqual({ ok: true, slug: 'other' })
    }
  })
})

describe('taxonomy terms, which have no date', () => {
  it('numbers a Chinese-only name within its creation year', () => {
    expect(generateSlug({ termKind: 'medium', titleZh: '油画', createdAt: '2027-01-02T08:00:00.000Z', taken: used(['2027-1']) })).toBe('2027-2')
  })

  it.each([
    ['2026-12-31T15:59:59.999Z', '2026-1'], ['2026-12-31T16:00:00.000Z', '2027-1'],
    ['2027-01-01T07:59:59.000+08:00', '2027-1'], ['2027-01-01', '2027-1'],
  ])('reads the creation year in Beijing time: %s', (createdAt, slug) => {
    expect(generateSlug({ termKind: 'medium', titleZh: '油画', createdAt, taken: none })).toBe(slug)
  })

  it('takes the present Beijing year for a term not saved yet', () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T20:00:00.000Z') })
    try {
      expect(generateSlug({ termKind: 'support', titleZh: '纸本', taken: none })).toBe('2027-1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to a temporary address when the creation time is unreadable', () => {
    expect(generateSlug({ termKind: 'medium', titleZh: '油画', createdAt: 'soon', taken: none, randomSuffix: suffixes('ab12cd34') })).toBe('ab12cd34')
  })

  it('ignores a date and still prefers the Latin name', () => {
    expect(generateSlug({ termKind: 'medium', titleEn: 'Ink', date: 1993, taken: none })).toBe('ink')
    expect(generateSlug({ termKind: 'medium', date: 1993, createdAt: '2027-01-02', taken: none })).toBe('2027-1')
  })

  it('does not use the creation year for other records', () => {
    expect(generateSlug({ titleZh: '无题', createdAt: '2027-01-02', taken: none, randomSuffix: suffixes('ab12cd34') })).toBe('ab12cd34')
  })
})

describe('a temporary address', () => {
  it('can be rebuilt by hand once the date is filled in', () => {
    expect(resolveSlug({ current: 'ab12cd34', regenerate: true, date: '1993', taken: none })).toEqual({ ok: true, slug: '1993-1' })
  })
})

describe('the reserved timeline anchor', () => {
  const collection = 'biographyEvents'

  it('is never generated for a biography event', () => {
    expect(generateSlug({ collection, titleEn: 'Content', taken: none })).toBe('content-2')
  })

  it('is refused when typed', () => {
    expect(resolveSlug({ collection, manual: 'content', taken: none })).toEqual({ ok: false, error: 'reserved' })
    expect(resolveSlug({ collection, current: '1993-1', manual: 'content', taken: none })).toEqual({ ok: false, error: 'reserved' })
  })

  it('is left alone where it already exists, and free elsewhere', () => {
    expect(resolveSlug({ collection, current: 'content', manual: 'content', taken: none })).toEqual({ ok: true, slug: 'content' })
    expect(resolveSlug({ collection: 'articles', manual: 'content', taken: none })).toEqual({ ok: true, slug: 'content' })
  })
})

describe('allowsTermChange', () => {
  it.each(['figure', 'abstract', 'landscape'])('locks kind and deletion of the genre %s', (slug) => {
    const stored = { kind: 'genre', slug }
    expect(allowsTermChange(stored, 'delete')).toBe(false)
    expect(allowsTermChange(stored, { kind: 'medium' })).toBe(false)
    expect(allowsTermChange(stored, { kind: null })).toBe(false)
    expect(allowsTermChange(stored, { kind: 'genre' })).toBe(true)
    expect(allowsTermChange(stored, {})).toBe(true)
  })

  it('leaves every other term free', () => {
    for (const stored of [{ kind: 'genre', slug: 'still-life' }, { kind: 'medium', slug: 'figure' }]) {
      expect(allowsTermChange(stored, 'delete')).toBe(true)
      expect(allowsTermChange(stored, { kind: 'support' })).toBe(true)
    }
  })
})

describe('duplicateSlug', () => {
  it('keeps a random suffix on a copy', () => {
    expect(duplicateSlug('blue', used(['blue']), suffixes('ab12cd34'))).toBe('blue-ab12cd34')
  })

  it('draws again when the copy address is taken', () => {
    expect(duplicateSlug('blue', used([], ['blue-aaaaaaaa']), suffixes('aaaaaaaa', 'bbbbbbbb'))).toBe('blue-bbbbbbbb')
  })

  it('gives a copy of a record without an address a valid one', () => {
    expect(duplicateSlug('', none, suffixes('ab12cd34'))).toBe('ab12cd34')
  })

  it('has a usable default random source', () => {
    expect(duplicateSlug('1993-1', none)).toMatch(/^1993-1-[0-9a-f]{8}$/)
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

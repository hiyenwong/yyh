import { describe, expect, it } from 'vitest'
import { listWorks, timelineEntries } from '../../src/lib/content/queries'
import type { ArchiveEntry } from '../../src/lib/content/types'

const work = (slug: string, title: string, date: string, extra: Partial<ArchiveEntry> = {}): ArchiveEntry =>
  ({ type: 'artwork', slug, title, date, images: [], ...extra })

describe('the default order of works', () => {
  it('puts newer works first and sorts works of one date by title', () => {
    const entries = [work('b', 'Trees', '1989'), work('a', 'Abstract', '1989'), work('c', 'Village', '1995'), work('d', 'Circle', '1989')]
    expect(listWorks(entries, {}, 'en').map(({ slug }) => slug)).toEqual(['c', 'a', 'd', 'b'])
  })

  it('no longer follows a stored display order', () => {
    const entries = [work('late', 'Zebra', '1989', { displayOrder: 0 }), work('early', 'Apple', '1989', { displayOrder: 9 })]
    expect(listWorks(entries, {}, 'en').map(({ slug }) => slug)).toEqual(['early', 'late'])
  })

  it('sorts Chinese titles with the Chinese collation and breaks a tie by address', () => {
    const entries = [work('x2', '树', '1989'), work('x1', '树', '1989'), work('y', '抽象', '1989')]
    expect(listWorks(entries, {}, 'zh').map(({ slug }) => slug)).toEqual(['y', 'x1', 'x2'])
  })

  it('is the sequence the viewer steps through', () => {
    const entries = [work('b', 'Beta', '1989'), work('a', 'Alpha', '1989'), work('g', 'Gamma', '1989')]
    const sequence = listWorks(entries, {}, 'en').map(({ slug }) => slug)
    const at = sequence.indexOf('b')
    expect([sequence[at - 1], sequence[at + 1]]).toEqual(['a', 'g'])
  })

  it('sorts same-date artworks A-Z in date-asc mode too while ignoring displayOrder', () => {
    const entries = [
      work('z', 'Zebra', '1989', { displayOrder: 0 }),
      work('a', 'Apple', '1989', { displayOrder: 9 }),
      work('m', 'Mango', '1989', { displayOrder: 2 }),
      work('older', 'Old Work', '1980', { displayOrder: 100 }),
    ]
    expect(listWorks(entries, { sort: 'date-asc' }, 'en').map(({ slug }) => slug)).toEqual(['older', 'a', 'm', 'z'])
  })

  it('sorts same-date timeline artworks A-Z in EN and ZH while ignoring displayOrder', () => {
    const enEntries = [
      work('z', 'Zebra', '1989', { displayOrder: 0 }),
      work('a', 'Apple', '1989', { displayOrder: 9 }),
      work('m', 'Mango', '1989', { displayOrder: 3 }),
    ]
    expect(timelineEntries(enEntries, { types: 'artwork' }, 'en').map(({ slug }) => slug)).toEqual(['a', 'm', 'z'])

    const zhEntries = [
      work('shu', '树', '1989', { displayOrder: 0 }),
      work('cx', '抽象', '1989', { displayOrder: 9 }),
    ]
    expect(timelineEntries(zhEntries, { types: 'artwork' }, 'zh').map(({ slug }) => slug)).toEqual(['cx', 'shu'])
  })
})

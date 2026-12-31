import { expect, it } from 'vitest'
import { prototypeArchive } from '../../src/lib/content/prototype'

it.each(['en', 'zh'] as const)('keeps UI overflow examples available without admitting them to CMS import in %s', (locale) => {
  const preview = prototypeArchive(locale)
  const catalogue = prototypeArchive(locale, { includeTestExamples: false })
  expect(preview.entries.map(({ slug }) => slug)).toEqual(expect.arrayContaining(['test-overflow-exhibition', 'test-undated-literature']))
  expect(catalogue.entries.some(({ slug }) => slug.startsWith('test-'))).toBe(false)
  expect(catalogue.entries.find(({ slug }) => slug === 'early-experience-and-last-style')?.date).toBe('2025-03-14')
  expect(preview.entries.filter(({ type }) => type === 'artwork')).toHaveLength(21)
  expect(preview.entries.find(({ slug }) => slug === 'test-pagination-1')?.area).toBe(0)
  expect(catalogue.entries.length).toBe(preview.entries.length - 6)
})

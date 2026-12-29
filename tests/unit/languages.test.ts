import { expect, it } from 'vitest'
import type { Field } from 'payload'
import { isBlank, publishedLanguages, readPath, sameValue, sharedFields, textPaths, writePath } from '../../src/lib/content/languages'
import { pageMetadata } from '../../src/lib/content/metadata'
import { bilingual } from './mode'

const fields: Field[] = [
  { name: 'title', type: 'text', localized: true },
  { type: 'collapsible', label: 'More', fields: [{ name: 'slug', type: 'text' }, { name: 'year', type: 'number', admin: { readOnly: true } }] },
  { name: 'seo', type: 'group', fields: [{ name: 'title', type: 'text', localized: true }, { name: 'image', type: 'upload', relationTo: 'media' }] },
  { name: 'note', type: 'ui', admin: {} }, { name: '_status', type: 'select', options: [] }, { name: 'updatedAt', type: 'date' },
]

it('separates shared fields from the text of each language', () => {
  expect(textPaths(fields)).toEqual(['title', 'seo.title'])
  expect(sharedFields(fields).map(({ path, isReadOnly }) => [path, isReadOnly])).toEqual([['slug', false], ['year', true], ['seo.image', false]])
})

it('reads one status for all languages or one for each', () => {
  expect([publishedLanguages('published'), publishedLanguages('draft'), publishedLanguages(null)]).toEqual([['en', 'zh'], [], []])
  expect(publishedLanguages({ en: 'draft', zh: 'published' })).toEqual(['zh'])
})

it('compares saved and submitted values by meaning and writes without changing the original', () => {
  expect([sameValue(null, ''), sameValue([], undefined), sameValue([{ id: 3 }], [3]), sameValue([1, 2], [2, 1]), sameValue(0, null)]).toEqual([true, true, true, false, false])
  const original = { seo: { title: 'a' } }
  expect(readPath(writePath(original, 'seo.image', 4), 'seo')).toEqual({ title: 'a', image: 4 })
  expect(original).toEqual({ seo: { title: 'a' } })
})

it.runIf(bilingual)('lists only published languages for search engines', () => {
  expect(Object.keys(pageMetadata('zh', '/works/a', 'A', undefined, undefined, ['zh']).alternates?.languages ?? {})).toEqual(['zh-Hans'])
  expect(Object.keys(pageMetadata('en', '/works', 'A').alternates?.languages ?? {})).toEqual(['en', 'zh-Hans'])
})

it('treats rich text without words or images as empty', () => {
  const body = (...children: unknown[]) => ({ root: { type: 'root', children: [{ type: 'paragraph', children }] } })
  for (const value of [null, undefined, '', '  ', [], { root: { type: 'root', children: [] } }, body(), body({ type: 'text', text: ' ' }, { type: 'linebreak' })]) {
    expect(isBlank(value), JSON.stringify(value)).toBe(true)
  }
  for (const value of ['a', 0, [1], body({ type: 'text', text: 'Essay' }), body({ type: 'upload', value: 1 }), body({ type: 'link', children: [{ type: 'text', text: 'Link' }] })]) {
    expect(isBlank(value), JSON.stringify(value)).toBe(false)
  }
})

import { expect, it } from 'vitest'
import type { Field } from 'payload'
import { HomePage } from '../../src/globals/home'
import { languagePairs } from '../../src/fields/language-pair'
import { retiredAdmin } from '../../src/fields/retired'
import { isBlank, needsEnglishLabel, plainValue, publishedLanguages, readPath, sameValue, sharedFields, textPaths, writePath } from '../../src/lib/content/languages'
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

it('collects all 13 HomePage shared fields across tabs and skips ui and virtual fields (U-01)', () => {
  expect(textPaths(HomePage.fields)).toEqual(['introduction'])
  expect(sharedFields(HomePage.fields).map(({ path }) => path)).toEqual([
    'featuredArtwork', 'briefYear',
    'figureWorks', 'abstractWorks', 'landscapeWorks', 'otherWorks', 'featuredPortrait',
    'featuredExhibitions', 'quotes', 'studioLogo', 'studioEmail', 'studioWechatId', 'studioWechatQr',
  ])
})

it('normalizes shared values with plainValue and preserves array ordering (U-02)', () => {
  expect([plainValue(null), plainValue(undefined), plainValue(''), plainValue([])]).toEqual([null, null, null, null])
  expect(plainValue({ id: 7, filename: 'a.webp' })).toBe(7)
  expect(plainValue([{ id: 2 }, 5])).toEqual([2, 5])
  expect(sameValue([{ id: 1 }, { id: 2 }], [1, 2])).toBe(true)
  expect(sameValue([1, 2], [2, 1])).toBe(false)
})

it('dynamically tracks non-retired shared fields and skips NoField retired fields when trackShared is enabled', () => {
  const sample: Field[] = [
    { name: 'text', type: 'textarea', localized: true },
    { name: 'sourceUrl', type: 'text' },
    { name: 'studioWechatId', type: 'text' },
    { name: 'studioWechatQr', type: 'upload', relationTo: 'media' },
    { name: 'displayOrder', type: 'number', admin: retiredAdmin },
    { name: 'sizeBucket', type: 'text', admin: { readOnly: true } },
    { name: 'hiddenFlag', type: 'text', admin: { hidden: true } },
    { name: 'uiBanner', type: 'ui', admin: {} },
  ]
  const names = languagePairs(sample, { trackShared: true })
    .flatMap((field) => ('name' in field && field.name ? [field.name] : []))
  expect(names).toContain('_sbase_sourceUrl')
  expect(names).toContain('_sbase_studioWechatId')
  expect(names).toContain('_sbase_studioWechatQr')
  expect(names).not.toContain('_sbase_displayOrder')
  expect(names).not.toContain('_sbase_sizeBucket')
  expect(names).not.toContain('_sbase_hiddenFlag')
  expect(names).not.toContain('_sbase_uiBanner')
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

it('raises the missing-English reminder only for a filled Chinese name with no English one', () => {
  // The reminder is the row-header badge: a row the editor has started (Chinese name filled) but
  // not finished (English copy still empty). Everything else — a blank new row, a completed row,
  // an English-only row — raises nothing. The badge lives in the row header, so it stays visible
  // whether the row is expanded or collapsed.
  expect(needsEnglishLabel('官方微博', '')).toBe(true)
  expect(needsEnglishLabel('官方微博', '   ')).toBe(true)
  expect(needsEnglishLabel('官方微博', null)).toBe(true)
  expect(needsEnglishLabel('官方微博', undefined)).toBe(true)
  expect(needsEnglishLabel('', '')).toBe(false)
  expect(needsEnglishLabel('', 'Official Weibo')).toBe(false)
  expect(needsEnglishLabel('官方微博', 'Official Weibo')).toBe(false)
  expect(needsEnglishLabel('  ', '')).toBe(false)
  expect(needsEnglishLabel(null, '')).toBe(false)
  expect(needsEnglishLabel('', null)).toBe(false)
})

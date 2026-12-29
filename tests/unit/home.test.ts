import { expect, it } from 'vitest'
import { belongsToGroup, homeLimits } from '../../src/lib/content/home'
import { countShown, selectedIds, selectionItem } from '../../src/lib/content/home-selection'
import { homePreviewLink, signHomePreview, verifyHomePreview, verifyPreview } from '../../src/lib/content/preview'
import { publicCsp } from '../../src/lib/http/traffic'
import type { PayloadRequest } from 'payload'

it('matches the number of places in the approved home page design', () => {
  expect(homeLimits).toEqual({ figureWorks: 4, abstractWorks: 5, landscapeWorks: 5, otherWorks: 4, featuredExhibitions: 9, quotes: 11 })
})

it('assigns works to the named groups and everything else to the last one', () => {
  expect(belongsToGroup(['figure', 'abstract'], 'abstract')).toBe(true)
  expect(belongsToGroup(['figure'], 'other')).toBe(false)
  expect(belongsToGroup(['still-life'], 'other')).toBe(true)
  expect(belongsToGroup([], 'other')).toBe(true)
})

it('counts only published items with text in the language, up to the limit', () => {
  const docs = [
    { id: 1, _status: 'published', title: { en: 'One', zh: '一' }, year: 1985, catalogueNumber: 'A-1', images: [{ url: '/full.webp', sizes: { thumbnail: { url: '/small.webp' } } }] },
    { id: 2, _status: 'published', title: { en: 'Two', zh: ' ' }, images: [] },
    { id: 3, _status: 'draft', title: { en: 'Three', zh: '三' } },
  ]
  const items = new Map(docs.flatMap((doc) => { const item = selectionItem('artworks', doc); return item ? [[item.id, item] as const] : [] }))
  expect(items.get(1)).toEqual({ id: 1, name: { en: 'One', zh: '一' }, meta: ['1985', 'A-1'], thumbnail: '/small.webp', published: ['en', 'zh'] })
  expect([countShown([1, 2, 3, 9], items, 'en', 5), countShown([1, 2, 3], items, 'zh', 5), countShown([1, 2], items, 'en', 1)]).toEqual([2, 1, 1])
  expect(selectionItem('exhibitions', { id: 4, _status: 'published', title: { zh: '展' }, startDate: '2001-02-03', poster: { url: '/poster.webp' } }))
    .toMatchObject({ meta: ['2001'], thumbnail: '/poster.webp', name: { zh: '展' } })
  expect(selectionItem('quotes', { id: 5, text: { en: 'Quote' } })).toMatchObject({ name: { en: 'Quote' }, meta: [], published: [] })
  expect(selectionItem('quotes', { id: 'x' })).toBeNull()
  const single = selectionItem('artworks', { id: 6, _status: { en: 'draft', zh: 'published' }, title: { en: 'Six', zh: '六' } })
  expect(['en', 'zh'].map((locale) => countShown([6], new Map(single && [[6, single]]), locale as 'en' | 'zh', 5))).toEqual([0, 1])
  expect(selectedIds([1, { id: 2 }, 'three', null])).toEqual([1, 2])
  expect([selectedIds(7), selectedIds(null)]).toEqual([[7], []])
})

it('keeps the home preview link stable while editing, then expires it', () => {
  const secret = 'test-secret'
  const now = 4 * 3_600_000 * 100_000
  const token = signHomePreview(secret, 'zh', 3, now)
  expect(signHomePreview(secret, 'zh', 3, now + 60_000)).toBe(token)
  expect(verifyHomePreview(secret, 'zh', 3, token, now)).toBe(true)
  expect(verifyHomePreview(secret, 'zh', 3, token, now + 4 * 3_600_000)).toBe(true)
  expect(verifyHomePreview(secret, 'zh', 3, token, now + 8 * 3_600_000)).toBe(false)
  expect(verifyHomePreview(secret, 'en', 3, token, now)).toBe(false)
  expect(verifyHomePreview(secret, 'zh', 4, token, now)).toBe(false)
  expect(verifyPreview(secret, 'zh:artworks:1:3', token, now)).toBe(false)
  expect(homePreviewLink('zh', { user: null } as PayloadRequest)).toBeNull()
})

it('allows framing only where asked', () => {
  expect(publicCsp('n')).toContain("frame-ancestors 'none'")
  expect(publicCsp('n', "'self'")).toContain("frame-ancestors 'self'")
})

it('switches the home preview to the other language with that language\'s token', async () => {
  const { previewInLanguage, shownPreviewLanguage } = await import('../../src/lib/content/preview-language')
  const link = 'http://127.0.0.1:3101/zh/preview/home?token=AAA&other=BBB'
  expect(shownPreviewLanguage(link)).toBe('zh')
  expect(previewInLanguage(link, 'zh')).toBe(link)
  const english = previewInLanguage(link, 'en')
  expect(english).toBe('http://127.0.0.1:3101/en/preview/home?token=BBB&other=AAA')
  expect(previewInLanguage(english, 'zh')).toBe(link)
  expect(previewInLanguage('/zh/preview/home?token=AAA', 'en')).toBe('/zh/preview/home?token=AAA')
})

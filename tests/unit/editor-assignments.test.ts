import { describe, expect, it } from 'vitest'
import { canManage, canManageAny, manageableKeys } from '../../src/access/collection-keys'
import { containsMedia, mediaPaths } from '../../src/lib/media/references'

describe('explicit editor assignments', () => {
  it('fails closed for absent or malformed assignments and preserves administrator access', () => {
    for (const user of [undefined, null, {}, { role: 'editor' }, { role: 'editor', assignedCollections: 'artworks' }, { role: 'visitor', assignedCollections: ['artworks'] }]) expect(canManage(user, 'artworks')).toBe(false)
    for (const key of manageableKeys) {
      expect(canManage({ role: 'admin' }, key)).toBe(true)
      expect(canManage({ role: 'editor', assignedCollections: [key] }, key)).toBe(true)
      expect(canManageAny({ role: 'editor', assignedCollections: [key] })).toBe(true)
      expect(canManage({ role: 'editor', assignedCollections: [] }, key)).toBe(false)
    }
    expect(canManage({ role: 'editor', assignedCollections: ['users'] }, 'users')).toBe(false)
    expect(canManageAny({ role: 'editor' })).toBe(false)
  })
  it('finds nested and localized Lexical images with id or populated value', () => {
    for (const value of [9, { id: 9 }]) expect(containsMedia({ zh: { children: [{ children: [{ type: 'upload', relationTo: 'media', value }] }] } }, 9)).toBe(true)
    expect(containsMedia({ type: 'upload', relationTo: 'artworks', value: 9 }, 9)).toBe(false)
    expect(containsMedia({ type: 'upload', relationTo: 'media', value: { id: 8, width: 9 } }, 9)).toBe(false)
    expect(mediaPaths([{ type: 'tabs', tabs: [{ label: 'Text', fields: [{ name: 'body', type: 'richText' }] }] }])).toEqual([{ path: 'body', rich: true, localized: false }])
    expect(mediaPaths([{ name: 'body', type: 'richText', localized: true }])).toEqual([{ path: 'body', rich: true, localized: true }])
    expect(mediaPaths([{ type: 'tabs', tabs: [{ name: 'translated', localized: true, fields: [{ name: 'caption', type: 'richText' }] }] }])).toEqual([{ path: 'translated.caption', rich: true, localized: true }])
    expect(containsMedia({ type: 'relationship', relationTo: 'media', value: 9 }, 9)).toBe(true)
    expect(containsMedia({ type: 'relationship', relationTo: 'media', value: { id: 9 } }, 9)).toBe(true)
    expect(containsMedia({ type: 'relationship', relationTo: 'artworks', value: 9 }, 9)).toBe(false)
    expect(containsMedia({ type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'media', value: 9 } }, children: [] }, 9)).toBe(true)
    expect(containsMedia({ type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'media', value: { id: 9 } } }, children: [] }, 9)).toBe(true)
    expect(containsMedia({ type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'artworks', value: 9 } }, children: [] }, 9)).toBe(false)
    expect(containsMedia({ type: 'link', fields: { linkType: 'internal', doc: { relationTo: 'artworks', value: 7 } }, children: [{ type: 'upload', relationTo: 'media', value: 9 }] }, 9)).toBe(true)
  })
})

import type { Field, PayloadRequest } from 'payload'
import { describe, expect, it, vi } from 'vitest'
import {
  collectMediaIds,
  isMediaSection,
  loadMediaUsedIn,
  mediaFieldPaths,
  mediaUsageById,
  readNested,
} from '../../src/lib/media/usage'

describe('media usage helpers', () => {
  it('extracts non-virtual media field paths and propagates localized flags', () => {
    const fields: Field[] = [
      { name: 'virtualImage', type: 'upload', relationTo: 'media', virtual: true },
      { name: 'cover', type: 'upload', relationTo: 'media' },
      { name: 'otherRef', type: 'relationship', relationTo: 'artworks' },
      { name: 'body', type: 'richText', localized: true },
      {
        type: 'tabs',
        tabs: [
          { label: 'Unnamed', fields: [{ name: 'poster', type: 'upload', relationTo: 'media' }] },
          { name: 'meta', localized: true, fields: [{ name: 'shareImage', type: 'upload', relationTo: 'media' }] },
        ],
      },
      {
        name: 'seo',
        type: 'group',
        fields: [{ name: 'image', type: 'upload', relationTo: 'media' }],
      },
      {
        type: 'collapsible',
        label: 'Extra',
        fields: [{ name: 'notes', type: 'richText' }],
      },
      {
        name: 'sections',
        type: 'blocks',
        blocks: [{ slug: 'gallery', fields: [{ name: 'photo', type: 'relationship', relationTo: 'media' }] }],
      },
    ]

    expect(mediaFieldPaths(fields)).toEqual([
      { path: 'cover', rich: false, localized: false },
      { path: 'body', rich: true, localized: true },
      { path: 'poster', rich: false, localized: false },
      { path: 'meta.shareImage', rich: false, localized: true },
      { path: 'seo.image', rich: false, localized: false },
      { path: 'notes', rich: true, localized: false },
      { path: 'sections.photo', rich: false, localized: false },
    ])
  })

  it('collects positive safe integer media IDs from values, objects, arrays, and Lexical nodes', () => {
    expect([...collectMediaIds([1, '2', '0', '-3', 'abc', { id: 4 }, { id: '5' }, null], false)]).toEqual([1, 2, 4, 5])
    expect([...collectMediaIds(42, true)]).toEqual([])
    expect([...collectMediaIds({
      root: {
        children: [
          { type: 'upload', relationTo: 'media', value: 7 },
          { type: 'upload', relationTo: 'media', value: { id: '8' } },
          { type: 'upload', relationTo: 'artworks', value: 9 },
          { type: 'relationship', relationTo: 'media', value: { id: 10 } },
          { type: 'relationship', relationTo: 'media', value: 11 },
          { type: 'relationship', relationTo: 'artworks', value: 12 },
          {
            type: 'link',
            fields: { linkType: 'internal', doc: { relationTo: 'media', value: 13 } },
            children: [{ type: 'text', text: 'file' }],
          },
          {
            type: 'autolink',
            fields: { linkType: 'internal', doc: { relationTo: 'media', value: { id: '14' } } },
            children: [],
          },
          {
            type: 'link',
            fields: { linkType: 'internal', doc: { relationTo: 'artworks', value: 15 } },
            children: [{ type: 'upload', relationTo: 'media', value: 16 }],
          },
          { type: 'text', text: '10' },
        ],
      },
    }, true)]).toEqual([7, 8, 10, 11, 13, 14, 16])
  })

  it('validates media sections and traverses nested arrays/objects', () => {
    expect(isMediaSection('artworks')).toBe(true)
    expect(isMediaSection('autosaveSandbox')).toBe(false)
    expect(isMediaSection(123)).toBe(false)
    expect(readNested({ items: [{ image: 1 }, { image: 2 }] }, ['items', 'image'])).toEqual([1, 2])
    expect(readNested(null, ['a'])).toBeUndefined()
  })

  it('returns undefined when guarded out and memoizes one scan across findMany rows', async () => {
    const baseReq = (overrides: Record<string, unknown> = {}) => ({
      user: { id: 1, role: 'admin' },
      context: {},
      locale: 'zh',
      fallbackLocale: false,
      query: {},
      payload: {
        config: {
          collections: [{ slug: 'artworks', versions: { drafts: true }, fields: [{ name: 'images', type: 'upload', relationTo: 'media', hasMany: true }] }],
          globals: [],
        },
        find: vi.fn().mockResolvedValue({ docs: [{ id: 10, _status: { en: 'published', zh: 'draft' }, images: [3] }], hasNextPage: false }),
        findGlobal: vi.fn(),
      },
      ...overrides,
    }) as unknown as PayloadRequest

    expect(await loadMediaUsedIn({ data: { id: 3 }, findMany: false, operation: 'read', req: baseReq() } as never)).toBeUndefined()
    expect(await loadMediaUsedIn({ data: { id: 3 }, findMany: true, operation: 'read', req: baseReq({ user: null }) } as never)).toBeUndefined()
    expect(await loadMediaUsedIn({ data: { id: 3 }, findMany: true, operation: 'update', req: baseReq() } as never)).toBeUndefined()
    expect(await loadMediaUsedIn({ data: { id: 3 }, findMany: true, operation: 'read', req: baseReq({ context: { isMediaUsageScan: true } }) } as never)).toBeUndefined()
    expect(await loadMediaUsedIn({ data: { id: 3 }, findMany: true, operation: 'read', req: baseReq({ context: { isPairRead: true } }) } as never)).toBeUndefined()
    expect(await loadMediaUsedIn({ data: { id: 'bad' }, findMany: true, operation: 'read', req: baseReq() } as never)).toBeUndefined()

    const req = baseReq()
    const [first, second] = await Promise.all([
      loadMediaUsedIn({ data: { id: 3 }, findMany: true, operation: 'read', req } as never),
      loadMediaUsedIn({ data: { id: 9 }, findMany: true, operation: 'read', req } as never),
    ])
    expect(first).toEqual(['artworks'])
    expect(second).toEqual([])
    expect(req.payload.find).toHaveBeenCalledTimes(2)
    expect((req.payload.find as ReturnType<typeof vi.fn>).mock.calls[0][0].req.context).toMatchObject({
      isMediaUsageScan: true,
      isPairRead: true,
    })
  })

  it('returns empty map when unauthenticated', async () => {
    const req = { user: null, payload: { find: vi.fn(), findGlobal: vi.fn() } } as unknown as PayloadRequest
    expect(await mediaUsageById(req)).toEqual(new Map())
    expect(req.payload.find).not.toHaveBeenCalled()
    expect(req.payload.findGlobal).not.toHaveBeenCalled()
  })
})

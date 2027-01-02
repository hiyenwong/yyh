import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Payload, TextField, TextareaField } from 'payload'
import sharp from 'sharp'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { guardEditorMedia } from '../../../src/lib/media/editor-access'
import { handleMissingMediaFile } from '../../../src/lib/media/missing-file-handler'
import type { User } from '../../../src/payload-types'
import { plainTextBody } from '../../../scripts/lib/import-local-design'

const richUpload = (id: number) => ({
  root: {
    type: 'root',
    version: 1,
    direction: null,
    format: '',
    indent: 0,
    children: [{ type: 'upload', version: 3, relationTo: 'media', value: id, fields: null }],
  },
})

function findFieldByName(fields: readonly unknown[], name: string): Record<string, unknown> | undefined {
  for (const raw of fields) {
    if (!raw || typeof raw !== 'object') continue
    const field = raw as Record<string, unknown>
    if (field.name === name) return field
    if (Array.isArray(field.fields)) {
      const nested = findFieldByName(field.fields, name)
      if (nested) return nested
    }
    if (Array.isArray(field.tabs)) {
      for (const tab of field.tabs) {
        if (tab && typeof tab === 'object' && Array.isArray((tab as Record<string, unknown>).fields)) {
          const nested = findFieldByName((tab as Record<string, unknown>).fields as unknown[], name)
          if (nested) return nested
        }
      }
    }
  }
  return undefined
}

describe('HIY-60 B1 Dashboard & Media', () => {
  let cms: Payload
  let admin: User
  let articlesEditor: User
  let unassignedEditor: User

  const makeImage = async (name: string, extra: Record<string, unknown> = {}) => {
    const data = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#7a6d58' } }).png().toBuffer()
    return cms.create({
      collection: 'media',
      locale: 'en',
      data: { alt: name, ...extra } as never,
      file: { data, mimetype: 'image/png', name: `${name}.png`, size: data.length },
    })
  }

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
    admin = await cms.create({ collection: 'users', data: { email: 'hiy60-admin@example.test', password: 'test-local-password', role: 'admin' } }) as unknown as User
    articlesEditor = await cms.create({ collection: 'users', data: { email: 'hiy60-articles@example.test', password: 'test-local-password', role: 'editor', assignedCollections: ['articles'] } }) as unknown as User
    unassignedEditor = await cms.create({ collection: 'users', data: { email: 'hiy60-empty@example.test', password: 'test-local-password', role: 'editor', assignedCollections: [] } }) as unknown as User
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('preserves A01 order, A02 columns, NoField virtual usedIn, HIY-73 hooks, A03 alt, A04 gallerySection, and HIY-16 descriptions', () => {
    const slugs = cms.config.collections.map((collection) => collection.slug)
    expect(slugs.slice(0, 7)).toEqual([
      'artworks',
      'taxonomyTerms',
      'exhibitions',
      'articles',
      'publications',
      'biographyEvents',
      'media',
    ])

    const media = cms.collections.media.config
    expect(media.admin.defaultColumns).toEqual(['mediaThumbnail', 'mediaCaption', 'usedIn'])
    expect(media.upload.handlers).toContain(handleMissingMediaFile)
    expect(media.hooks.beforeOperation[0]).toBe(guardEditorMedia)

    const usedIn = findFieldByName(media.fields, 'usedIn')
    expect(usedIn).toBeDefined()
    expect(usedIn?.virtual).toBe(true)
    expect((usedIn?.admin as Record<string, unknown> | undefined)?.hidden).not.toBe(true)
    expect(((usedIn?.admin as Record<string, unknown> | undefined)?.components as Record<string, unknown> | undefined)?.Field)
      .toBe('/components/admin/NoField#NoField')

    const alt = findFieldByName(media.fields, 'alt') as unknown as TextField
    expect(alt.localized).toBe(true)
    expect(alt.required).toBe(true)
    expect(alt.admin?.description).toEqual({
      en: expect.stringMatching(/screen readers/i),
      zh: expect.stringMatching(/读屏/),
    })

    const gallerySection = findFieldByName(media.fields, 'gallerySection') as unknown as TextField
    expect(gallerySection.localized).toBe(true)
    expect(gallerySection.label).toEqual({ en: 'Gallery Section — Chinese', zh: '图册区块 — 中文' })
    expect(gallerySection.admin?.description).toEqual({
      en: 'Optional heading for this image in a publication gallery.',
      zh: '可为这张图片指定出版物图册中的区块标题。',
    })
    const otherGallerySection = findFieldByName(media.fields, '_other_gallerySection') as unknown as TextField
    expect(otherGallerySection.label).toEqual({ en: 'Gallery Section — English', zh: '图册区块 — 英文' })

    const credit = findFieldByName(media.fields, 'credit') as unknown as TextField
    expect(credit.required).toBeFalsy()
    expect(JSON.stringify(credit.admin?.description ?? '')).not.toMatch(/Not shown on website|前台暂不显示/)

    const caption = findFieldByName(media.fields, 'caption') as unknown as TextareaField
    expect(JSON.stringify(caption.admin?.description ?? '')).not.toMatch(/Not shown on website|前台暂不显示/)

    const copyright = findFieldByName(media.fields, 'copyright') as unknown as TextField
    expect(copyright.required).toBeFalsy()
    expect(copyright.admin?.description).toEqual({
      en: expect.stringMatching(/Not shown on website/),
      zh: expect.stringMatching(/前台暂不显示/),
    })
  })

  it('enforces A03 required alt, preserves A04 gallerySection, and allows A05 empty/cleared credit and copyright', async () => {
    const data = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#555' } }).png().toBuffer()
    await expect(cms.create({
      collection: 'media',
      locale: 'en',
      data: { credit: 'Studio', copyright: 'Studio' } as never,
      file: { data, mimetype: 'image/png', name: 'missing-alt.png', size: data.length },
    })).rejects.toThrow()

    const created = await makeImage('rights-optional', { gallerySection: 'Inside pages' })
    expect(created.credit ?? null).toBeNull()
    expect(created.copyright ?? null).toBeNull()
    expect(created.gallerySection).toBe('Inside pages')

    const withRights = await cms.update({
      collection: 'media',
      id: created.id,
      locale: 'en',
      data: { credit: 'Temp Credit', copyright: 'Temp Copyright', gallerySection: 'Unfold' },
    })
    expect(withRights).toMatchObject({ credit: 'Temp Credit', copyright: 'Temp Copyright', gallerySection: 'Unfold' })

    const cleared = await cms.update({
      collection: 'media',
      id: created.id,
      locale: 'en',
      data: { credit: '', copyright: '' },
    })
    expect(cleared.credit).toBe('')
    expect(cleared.copyright).toBe('')
    expect(cleared.gallerySection).toBe('Unfold')
  })

  it('computes usedIn with HIY-48 draft isolation, ignores autosaveSandbox, hides from anonymous/findByID, and avoids N+1', async () => {
    const draftWorkImg = await makeImage('hiy60-draft-work')
    const pubWorkImg = await makeImage('hiy60-pub-work')
    const enDraftArticleImg = await makeImage('hiy60-en-draft-article')
    const draftHomeImg = await makeImage('hiy60-draft-home')
    const aboutImg = await makeImage('hiy60-about')
    const unusedImg = await makeImage('hiy60-unused')
    const sandboxImg = await makeImage('hiy60-sandbox')

    await cms.create({
      collection: 'artworks',
      draft: true,
      locale: 'en',
      data: { title: 'SECRET draft artwork', images: [draftWorkImg.id] },
    })
    const pubWork = await cms.create({
      collection: 'artworks',
      draft: true,
      locale: 'en',
      data: { title: 'Public artwork', dateValue: '2020', datePrecision: 'year', images: [pubWorkImg.id] },
    })
    await cms.update({ collection: 'artworks', id: pubWork.id, locale: 'en', data: { _status: 'published' } })

    const article = await cms.create({
      collection: 'articles',
      draft: true,
      locale: 'zh',
      data: { title: '已发布中文文章', body: plainTextBody(['公开正文']), type: 'literature' },
    })
    await cms.update({ collection: 'articles', id: article.id, locale: 'zh', data: { _status: 'published' } })
    await cms.update({
      collection: 'articles',
      id: article.id,
      locale: 'en',
      draft: true,
      data: { title: 'SECRET en draft', body: richUpload(enDraftArticleImg.id) as never },
    })

    await cms.updateGlobal({
      slug: 'homePage',
      draft: true,
      data: { featuredPortrait: draftHomeImg.id, _status: 'draft' },
    })
    await cms.updateGlobal({
      slug: 'aboutPage',
      data: { photos: [aboutImg.id] },
    })
    await cms.create({
      collection: 'autosaveSandbox',
      draft: true,
      data: { title: 'Sandbox row', note: richUpload(sandboxImg.id) as never },
      overrideAccess: true,
    })

    const mapUsedIn = (docs: Array<{ id: number; usedIn?: unknown }>) =>
      Object.fromEntries(docs.map((doc) => [doc.id, doc.usedIn]))

    const findSpy = vi.spyOn(cms, 'find')
    const findGlobalSpy = vi.spyOn(cms, 'findGlobal')
    try {
      const adminList = await cms.find({
        collection: 'media',
        user: admin,
        overrideAccess: false,
        limit: 50,
        where: { filename: { contains: 'hiy60-' } },
      })
      expect(adminList.docs.length).toBeGreaterThanOrEqual(7)
      expect(mapUsedIn(adminList.docs)).toMatchObject({
        [draftWorkImg.id]: ['artworks'],
        [pubWorkImg.id]: ['artworks'],
        [enDraftArticleImg.id]: ['articles'],
        [draftHomeImg.id]: ['homePage'],
        [aboutImg.id]: ['aboutPage'],
        [unusedImg.id]: [],
        [sandboxImg.id]: [],
      })

      // Zero N+1: 1 outer media find + 2 passes (live/draft) per versioned collection (5 * 2 = 10),
      // and 2 passes for homePage + 1 pass each for aboutPage/siteSettings (4 global calls).
      const innerCollectionCalls = findSpy.mock.calls.filter(([args]) => args.collection !== 'media')
      expect(innerCollectionCalls).toHaveLength(10)
      expect(findGlobalSpy).toHaveBeenCalledTimes(4)
    } finally {
      findSpy.mockRestore()
      findGlobalSpy.mockRestore()
    }

    const articleEditorList = await cms.find({
      collection: 'media',
      user: articlesEditor,
      overrideAccess: false,
      limit: 50,
      where: { filename: { contains: 'hiy60-' } },
    })
    expect(mapUsedIn(articleEditorList.docs)).toMatchObject({
      [draftWorkImg.id]: [],
      [pubWorkImg.id]: ['artworks'],
      [enDraftArticleImg.id]: ['articles'],
      [draftHomeImg.id]: [],
      [aboutImg.id]: ['aboutPage'],
      [unusedImg.id]: [],
      [sandboxImg.id]: [],
    })

    const unassignedList = await cms.find({
      collection: 'media',
      user: unassignedEditor,
      overrideAccess: false,
      limit: 50,
      where: { filename: { contains: 'hiy60-' } },
    })
    expect(mapUsedIn(unassignedList.docs)).toMatchObject({
      [draftWorkImg.id]: [],
      [pubWorkImg.id]: ['artworks'],
      [enDraftArticleImg.id]: [],
      [draftHomeImg.id]: [],
      [aboutImg.id]: ['aboutPage'],
      [unusedImg.id]: [],
      [sandboxImg.id]: [],
    })

    const anonFindSpy = vi.spyOn(cms, 'find')
    try {
      const publicList = await cms.find({
        collection: 'media',
        overrideAccess: false,
        limit: 50,
        where: { filename: { contains: 'hiy60-' } },
      })
      for (const doc of publicList.docs) expect(doc.usedIn).toBeUndefined()
      expect(anonFindSpy.mock.calls.filter(([args]) => args.collection !== 'media')).toHaveLength(0)
    } finally {
      anonFindSpy.mockRestore()
    }

    const adminSingle = await cms.findByID({ collection: 'media', id: pubWorkImg.id, user: admin, overrideAccess: false })
    const editorSingle = await cms.findByID({ collection: 'media', id: pubWorkImg.id, user: articlesEditor, overrideAccess: false })
    expect(adminSingle.usedIn).toBeUndefined()
    expect(editorSingle.usedIn).toBeUndefined()
  })

  it('collects usedIn from Lexical relationship and link/autolink media nodes in artwork bodies with draft isolation', async () => {
    const relImg = await makeImage('hiy60-rel-node')
    const linkImg = await makeImage('hiy60-link-node')
    const autoImg = await makeImage('hiy60-autolink-node')
    const zhDraftImg = await makeImage('hiy60-zh-draft-node')

    // The cover is another image, so relImg is reached through the text alone.
    const cover = await makeImage('hiy60-rel-cover')

    const work = await cms.create({
      collection: 'artworks',
      draft: true,
      locale: 'en',
      data: {
        title: 'usedIn node shapes',
        images: [cover.id],
        body: {
          root: {
            type: 'root', direction: null, format: '', indent: 0, version: 1,
            children: [
              { type: 'relationship', version: 2, relationTo: 'media', value: relImg.id },
              {
                type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
                children: [{
                  type: 'link', version: 3, direction: null, format: '', indent: 0,
                  fields: { linkType: 'internal', doc: { relationTo: 'media', value: linkImg.id } },
                  children: [{ type: 'text', version: 1, text: 'Plate link', detail: 0, format: 0, mode: 'normal', style: '' }],
                }],
              },
              {
                type: 'autolink', version: 1, fields: { linkType: 'internal', doc: { relationTo: 'media', value: autoImg.id } },
                children: [{ type: 'text', version: 1, text: 'https://example.test/file', detail: 0, format: 0, mode: 'normal', style: '' }],
              },
            ],
          },
        } as never,
      },
    })
    // HIY-122: the relationship node is stored as the upload node it stands for.
    expect((work.body as { root: { children: Array<{ type: string }> } }).root.children[0]?.type).toBe('upload')
    await cms.create({
      collection: 'artworks',
      draft: true,
      locale: 'zh',
      data: { title: '仅草稿作品', body: richUpload(zhDraftImg.id) as never },
    })

    const mapUsedIn = (docs: Array<{ id: number; usedIn?: unknown }>) =>
      Object.fromEntries(docs.map((doc) => [doc.id, doc.usedIn]))
    const where = { filename: { contains: 'hiy60-' }, and: [{ filename: { contains: 'node' } }] }

    const adminList = await cms.find({ collection: 'media', user: admin, overrideAccess: false, limit: 50, where })
    expect(mapUsedIn(adminList.docs)).toMatchObject({
      [relImg.id]: ['artworks'],
      [linkImg.id]: ['artworks'],
      [autoImg.id]: ['artworks'],
      [zhDraftImg.id]: ['artworks'],
    })

    const articlesEditorList = await cms.find({ collection: 'media', user: articlesEditor, overrideAccess: false, limit: 50, where })
    expect(mapUsedIn(articlesEditorList.docs)).toMatchObject({
      [relImg.id]: [],
      [linkImg.id]: [],
      [autoImg.id]: [],
      [zhDraftImg.id]: [],
    })
  })
})

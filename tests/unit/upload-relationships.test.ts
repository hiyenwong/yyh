import { describe, expect, it } from 'vitest'
import { sameText } from '../../src/fields/pair-array'
import { uploadRelationshipsAsUploads } from '../../src/lib/content/upload-relationships'

const isUpload = (slug: string) => slug === 'media'
// Stands for the check the save makes: the file is one that exists.
const exists = (slug: string, id: number) => slug === 'media' && id === 7
const rich = (...children: object[]) => ({ root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children } })
const relationship = (relationTo: string, value: unknown) => ({ type: 'relationship', version: 2, format: '', relationTo, value })
const paragraph = (text: string) => ({ type: 'paragraph', version: 1, children: [{ type: 'text', version: 1, text }] })
const nodes = (value: unknown) => (value as ReturnType<typeof rich>).root.children as Record<string, unknown>[]
const upload = (value: number) => ({ type: 'upload', version: 3, format: '', relationTo: 'media', value, fields: null, id: expect.stringMatching(/^[0-9a-f]{24}$/) })

describe('relationship nodes that point to an upload collection', () => {
  it.each([['中文', '前文'], ['English', 'Before']])('become upload nodes in %s text, keeping the file and the order', (_, text) => {
    const result = uploadRelationshipsAsUploads(rich(paragraph(text), relationship('media', 7), paragraph(text)), isUpload)
    expect(nodes(result)).toEqual([paragraph(text), upload(7), paragraph(text)])
  })

  it('takes the ID of a populated document', () => {
    const result = uploadRelationshipsAsUploads(rich(relationship('media', { id: 7, alt: 'x' })), isUpload)
    expect(nodes(result)).toEqual([upload(7)])
  })

  it('finds nodes below other nodes', () => {
    const result = uploadRelationshipsAsUploads(rich({ type: 'list', children: [{ type: 'listitem', children: [relationship('media', 7)] }] }), isUpload)
    expect(nodes(result)).toEqual([{ type: 'list', children: [{ type: 'listitem', children: [upload(7)] }] }])
  })

  it('gives two uses of one file their own node IDs', () => {
    const [first, second] = nodes(uploadRelationshipsAsUploads(rich(relationship('media', 7), relationship('media', 7)), isUpload))
    expect(first?.id).not.toBe(second?.id)
  })

  it('answers the same for the same text, and changes nothing the second time', () => {
    const source = rich(relationship('media', 7))
    const once = uploadRelationshipsAsUploads(source, isUpload)
    expect(uploadRelationshipsAsUploads(source, isUpload)).toEqual(once)
    expect(uploadRelationshipsAsUploads(once, isUpload)).toBe(once)
    expect(nodes(source)[0]?.type).toBe('relationship')
  })

  it('counts the old and the stored form as the same text, and another file as another text', () => {
    const old = rich(relationship('media', 7))
    expect(sameText(old, uploadRelationshipsAsUploads(old, isUpload))).toBe(true)
    expect(sameText(old, uploadRelationshipsAsUploads(rich(relationship('media', 8)), isUpload))).toBe(false)
  })

  it('converts only the files it is told exist', () => {
    const result = uploadRelationshipsAsUploads(rich(relationship('media', 8), relationship('media', 7)), exists)
    expect(nodes(result)).toEqual([relationship('media', 8), upload(7)])
  })

  it('leaves relationships to other collections, and values that are no rich text, as they are', () => {
    const artworks = rich(relationship('artworks', 3))
    expect(uploadRelationshipsAsUploads(artworks, isUpload)).toBe(artworks)
    // No ID of a file: such a node is left for validation to refuse.
    for (const value of [null, '7', 'abc', 1.5]) {
      const text = rich(relationship('media', value))
      expect(uploadRelationshipsAsUploads(text, isUpload)).toBe(text)
    }
    for (const value of [null, undefined, 'text', {}]) expect(uploadRelationshipsAsUploads(value, isUpload)).toBe(value)
  })
})

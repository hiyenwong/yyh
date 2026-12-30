import { expect, it } from 'vitest'
import { mergePreface, prefaceText } from '../../src/lib/content/exhibition-preface'

const paragraph = (text: string) => ({ type: 'paragraph', version: 1, children: [{ type: 'text', version: 1, text }] })
const body = (text: string) => ({ root: { type: 'root', version: 1, children: [paragraph(text)] } })

it('prepends a distinct summary without losing rich content', () => {
  const original = body('Body')
  const merged = mergePreface('Summary', original)
  expect(prefaceText(merged)).toBe('Summary\nBody')
  expect(merged?.root.children[1]).toEqual(original.root.children[0])
  expect(original.root.children).toHaveLength(1)
})

it('does not duplicate the opening paragraph after whitespace normalization', () => {
  expect(mergePreface('  First \n paragraph ', body('First paragraph'))).toEqual(body('First paragraph'))
  expect(mergePreface('', body('Body'))).toEqual(body('Body'))
  expect(prefaceText(mergePreface('Summary only', null))).toBe('Summary only')
  expect(mergePreface(null, null)).toBeNull()
})

it('stops on unknown stored shapes instead of discarding them', () => {
  expect(() => mergePreface('Summary', { custom: 'unknown' })).toThrow('Unrecognized exhibition body')
  expect(() => mergePreface(42, null)).toThrow('Unrecognized exhibition summary')
  expect(() => mergePreface(null, { root: { type: 'root', children: [{ type: 'mystery' }] } })).toThrow('Unrecognized exhibition body node type mystery')
})

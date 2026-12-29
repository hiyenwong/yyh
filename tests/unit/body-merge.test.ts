import { describe, expect, it } from 'vitest'
import { excerptFromRichText, mergeSummaryIntoBody, plainTextOfRichText, plainTextToRichText } from '../../src/lib/content/body-merge'

const body = (...paragraphs: string[]) => ({
  root: {
    type: 'root', direction: null, format: '', indent: 0, version: 1,
    children: paragraphs.map((text) => ({
      type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
      children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
    })),
  },
})

describe('plainTextOfRichText', () => {
  it('reads paragraphs line by line', () => {
    expect(plainTextOfRichText(body('First paragraph.', 'Second paragraph.'))).toBe('First paragraph.\nSecond paragraph.')
  })

  it('reads no text from a blank document', () => {
    expect(plainTextOfRichText(body(''))).toBe('')
    expect(plainTextOfRichText(null)).toBe('')
    expect(plainTextOfRichText({ root: { children: [] } })).toBe('')
  })

  it('keeps the text of a link inline', () => {
    const linked = {
      root: {
        type: 'root', direction: null, format: '', indent: 0, version: 1,
        children: [{
          type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
          children: [
            { type: 'text', version: 1, text: 'See ', detail: 0, format: 0, mode: 'normal', style: '' },
            {
              type: 'link', version: 1, direction: null, format: '', indent: 0,
              fields: { url: 'https://example.com' },
              children: [{ type: 'text', version: 1, text: 'the source', detail: 0, format: 0, mode: 'normal', style: '' }],
            },
            { type: 'text', version: 1, text: ' for more.', detail: 0, format: 0, mode: 'normal', style: '' },
          ],
        }],
      },
    }
    expect(plainTextOfRichText(linked)).toBe('See the source for more.')
  })
})

describe('plainTextToRichText', () => {
  it('makes one paragraph per non-empty line', () => {
    const converted = plainTextToRichText('第一行\n\n第二行\n   \n第三行') as { root: { children: unknown[] } }
    expect(converted.root.children).toHaveLength(3)
    expect(plainTextOfRichText(converted)).toBe('第一行\n第二行\n第三行')
  })
})

describe('mergeSummaryIntoBody', () => {
  it('returns the body untouched when the summary is blank', () => {
    const original = body('正文。')
    expect(mergeSummaryIntoBody('', original)).toBe(original)
    expect(mergeSummaryIntoBody('   ', original)).toBe(original)
    expect(mergeSummaryIntoBody(null, original)).toBe(original)
  })

  it('turns a blank body into the summary text', () => {
    const merged = mergeSummaryIntoBody('只有摘要。', null) as { root: { children: unknown[] } }
    expect(merged.root.children).toHaveLength(1)
    expect(plainTextOfRichText(merged)).toBe('只有摘要。')
  })

  it('prepends the summary paragraphs before the body', () => {
    const merged = mergeSummaryIntoBody('摘要一。\n摘要二。', body('正文一。', '正文二。')) as { root: { children: unknown[] } }
    expect(merged.root.children).toHaveLength(4)
    expect(plainTextOfRichText(merged)).toBe('摘要一。\n摘要二。\n正文一。\n正文二。')
  })

  it('does not duplicate a summary the body already opens with, whitespace aside', () => {
    const original = body('摘要 文字。\n正文。')
    expect(mergeSummaryIntoBody('摘要文字。', original)).toBe(original)
    expect(mergeSummaryIntoBody(' 摘要 文字。 ', original)).toBe(original)
  })

  it('merges when the body only starts similarly', () => {
    const merged = mergeSummaryIntoBody('摘要。', body('摘要。续文。'))
    expect(plainTextOfRichText(merged)).toBe('摘要。\n摘要。续文。')
  })

  it('keeps the body root properties when merging', () => {
    const withExtra = { ...body('正文。'), extra: 'kept' }
    const merged = mergeSummaryIntoBody('摘要。', withExtra) as Record<string, unknown>
    expect(merged.extra).toBe('kept')
  })
})

describe('excerptFromRichText', () => {
  it('trims the plain text of the body', () => {
    expect(excerptFromRichText(body('  正文。  '))).toBe('正文。')
    expect(excerptFromRichText(body('第一段。\n第二段。'))).toBe('第一段。\n第二段。')
  })

  it('has no excerpt for a blank body', () => {
    expect(excerptFromRichText(body(''))).toBeUndefined()
    expect(excerptFromRichText(null)).toBeUndefined()
  })
})

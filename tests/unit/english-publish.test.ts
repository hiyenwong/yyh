import { afterEach, describe, expect, it, vi } from 'vitest'
import { englishOf, englishPublishBody, writeUnpublishedMark } from '../../src/components/admin/english-publish'
import { requestStatus } from '../../src/components/admin/publish-requests'

describe('englishOf', () => {
  it('reads the English copies by the path of their text, inside groups too', () => {
    expect(englishOf({ text: '中', _other_text: 'English', seo: { title: '标题', _other_title: null } })).toEqual({ text: 'English', 'seo.title': null })
  })
})

describe('englishPublishBody', () => {
  it('sends the opened English as the original and the current Chinese as the copy and its baseline, and no plain field', () => {
    const body = englishPublishBody({ text: 'English at click', 'seo.title': 'Opened SEO' }, { text: '当前中文', seo: { title: '当前标题' } })
    expect(body).toEqual({
      _orig_text: 'English at click', _other_text: '当前中文', _base_text: '当前中文',
      seo: { _orig_title: 'Opened SEO', _other_title: '当前标题', _base_title: '当前标题' },
    })
    expect(body).not.toHaveProperty('text')
  })
})

describe('writeUnpublishedMark', () => {
  it('writes and clears the mark, and leaves a missing record alone', () => {
    const saved: Record<string, unknown> = { id: 1 }
    writeUnpublishedMark(saved, true)
    expect(saved._pairUnpublished).toBe(true)
    writeUnpublishedMark(saved, false)
    expect('_pairUnpublished' in saved).toBe(false)
    expect(() => writeUnpublishedMark(undefined, true)).not.toThrow()
  })
})

describe('requestStatus', () => {
  afterEach(() => vi.unstubAllGlobals())
  const answer = (body: unknown, status = 200) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

  it('sends PATCH by default, and the method it is given for a global', async () => {
    const fetchMock = answer({ doc: { updatedAt: 'a' } })
    vi.stubGlobal('fetch', fetchMock)
    await requestStatus('/api/quotes/1', 'published', '')
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH')
    await requestStatus('/api/globals/homePage', 'published', '', 'POST')
    expect(fetchMock.mock.calls[1][1].method).toBe('POST')
  })

  it('sends the extra body with the status', async () => {
    const fetchMock = answer({ doc: {} })
    vi.stubGlobal('fetch', fetchMock)
    await requestStatus('/api/quotes/1', 'published', '', 'PATCH', { _orig_text: 'x' })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ _orig_text: 'x', _status: 'published' })
  })

  it('reads the mark of the other language from the doc of a record and from the result of a global', async () => {
    vi.stubGlobal('fetch', answer({ doc: { updatedAt: 'a', _pairUnpublished: true } }))
    expect(await requestStatus('/x', 'published', '')).toEqual({ kind: 'done', updatedAt: 'a', hasUnpublished: true })
    vi.stubGlobal('fetch', answer({ result: { updatedAt: 'b', _pairUnpublished: true } }))
    expect(await requestStatus('/x', 'published', '', 'POST')).toEqual({ kind: 'done', updatedAt: 'b', hasUnpublished: true })
    vi.stubGlobal('fetch', answer({ result: { updatedAt: 'c' } }))
    expect(await requestStatus('/x', 'published', '', 'POST')).toEqual({ kind: 'done', updatedAt: 'c', hasUnpublished: false })
  })
})

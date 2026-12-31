import { describe, expect, it, vi } from 'vitest'

vi.mock('../../src/components/admin/CellLink', () => ({ CellLink: ({ children }: { children: unknown }) => children }))

const { ExhibitionPeriodCell, ExhibitionVenueCell, PublishedAtCell } = await import('../../src/components/admin/ListCells')

// The text a cell renders, from a rendered element tree.
const text = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (node && typeof node === 'object' && 'props' in node) return text((node as { props: { children?: unknown } }).props.children)
  return ''
}

function props(findByID: () => Promise<unknown>) {
  const logger = { error: vi.fn() }
  return {
    logger,
    cell: {
      rowData: { id: 7, _status: 'draft', startDate: '2026-03-01T00:00:00.000Z', endDate: '2026-04-01T00:00:00.000Z' },
      payload: { findByID, logger, config: { routes: { admin: '/admin' } } }, collectionSlug: 'exhibitions', link: false, i18n: { language: 'en' },
    } as never,
  }
}

describe('the period of an exhibition in the list', () => {
  it('shows the latest row dates even when another language is public', async () => {
    const { cell } = props(async () => ({ _status: { en: 'draft', zh: 'published' }, startDate: '2020-01-01T00:00:00.000Z', endDate: '2020-02-01T00:00:00.000Z' }))
    expect(text(await ExhibitionPeriodCell(cell))).toBe('2026-03-01 – 2026-04-01')
  })

  it('renders the row without depending on a public record read', async () => {
    const failure = new Error('database unavailable')
    const { cell, logger } = props(async () => { throw failure })
    expect(text(await ExhibitionPeriodCell(cell))).toContain('2026-03-01')
    expect(logger.error).not.toHaveBeenCalled()
  })
})

describe('the venue of an exhibition in the list', () => {
  it('combines venue and city without discarding either missing value', () => {
    const cell = (rowData: Record<string, unknown>) => ({ rowData, link: false }) as never
    expect(text(ExhibitionVenueCell(cell({ venue: 'Museum', city: 'Shanghai' })))).toBe('Museum（Shanghai）')
    expect(text(ExhibitionVenueCell(cell({ venue: 'Museum' })))).toBe('Museum')
    expect(text(ExhibitionVenueCell(cell({ city: 'Shanghai' })))).toBe('Shanghai')
    expect(text(ExhibitionVenueCell(cell({})))).toBe('—')
  })
})

describe('the publishedAt column of articles and publications (State 19)', () => {
  it('formats by UTC precision and displays localized empty labels', () => {
    const cell = (rowData: Record<string, unknown>, language: 'en' | 'zh' = 'en') =>
      ({ rowData, link: false, i18n: { language } }) as never
    expect(text(PublishedAtCell(cell({ publishedAt: '2004-01-01T00:00:00.000Z', publishedAtPrecision: 'year' }, 'en')))).toBe('2004')
    expect(text(PublishedAtCell(cell({ publishedAt: '2004-06-01T00:00:00.000Z', publishedAtPrecision: 'month' }, 'zh')))).toBe('2004-06')
    expect(text(PublishedAtCell(cell({ publishedAt: '2004-06-18T12:00:00.000Z', publishedAtPrecision: null }, 'en')))).toBe('2004-06-18')
    expect(text(PublishedAtCell(cell({ publishedAt: null, publishedAtPrecision: null }, 'en')))).toBe('Not set')
    expect(text(PublishedAtCell(cell({ publishedAt: null, publishedAtPrecision: null }, 'zh')))).toBe('未填写')
  })
})

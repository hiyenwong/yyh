import { describe, expect, it, vi } from 'vitest'

vi.mock('../../src/components/admin/CellLink', () => ({
  CellLink: ({ children, href }: { children: unknown; href: string }) => ({ type: 'CellLink', props: { href, children } }),
}))

const {
  ExhibitionPeriodCell,
  ExhibitionVenueCell,
  MediaCaptionCell,
  MediaThumbnailCell,
  MediaUsedInCell,
  PublishedAtCell,
} = await import('../../src/components/admin/ListCells')

// The text a cell renders, from a rendered element tree (expanding nested function components).
const expand = (node: unknown): unknown => {
  if (node && typeof node === 'object' && 'type' in node && typeof (node as { type: unknown }).type === 'function') {
    const el = node as { type: (props: Record<string, unknown>) => unknown; props: Record<string, unknown> }
    return expand(el.type(el.props))
  }
  return node
}

const text = (node: unknown): string => {
  const resolved = expand(node)
  if (typeof resolved === 'string' || typeof resolved === 'number') return String(resolved)
  if (Array.isArray(resolved)) return resolved.map(text).join('')
  if (resolved && typeof resolved === 'object' && 'props' in resolved) return text((resolved as { props: { children?: unknown } }).props.children)
  return ''
}

const findElements = (node: unknown, predicate: (el: { type: unknown; props: Record<string, unknown> }) => boolean, found: { type: unknown; props: Record<string, unknown> }[] = []): { type: unknown; props: Record<string, unknown> }[] => {
  const resolved = expand(node)
  if (Array.isArray(resolved)) {
    for (const item of resolved) findElements(item, predicate, found)
    return found
  }
  if (resolved && typeof resolved === 'object' && 'type' in resolved && 'props' in resolved) {
    const el = resolved as { type: unknown; props: Record<string, unknown> }
    if (predicate(el)) found.push(el)
    findElements(el.props.children, predicate, found)
  }
  return found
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

describe('Media list cells (HIY-60 A02)', () => {
  const mediaProps = (rowData: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    rowData,
    payload: { config: { routes: { admin: '/admin' } } },
    collectionSlug: 'media',
    link: false,
    i18n: { language: 'en' },
    ...extra,
  }) as never

  it('picks thumbnail URL in priority order, rejects unsafe URLs, and links when first column', () => {
    const withSize = MediaThumbnailCell(mediaProps({
      id: 1,
      filename: 'plate.webp',
      alt: 'Plate alt',
      sizes: { thumbnail: { url: '/api/media/file/plate-480.webp' } },
      thumbnailURL: '/api/media/file/thumb.webp',
      url: '/api/media/file/full.webp',
    }, { link: true }))
    const imgs = findElements(withSize, (el) => el.type === 'img')
    expect(imgs).toHaveLength(1)
    expect(imgs[0].props).toMatchObject({ src: '/api/media/file/plate-480.webp', alt: 'Plate alt' })
    expect(text(withSize)).toBe('plate.webp')
    const links = findElements(withSize, (el) => typeof el.props.href === 'string')
    expect(links[0]?.props.href).toBe('/admin/collections/media/1')

    const withFallback = MediaThumbnailCell(mediaProps({
      id: 2,
      filename: 'fallback.webp',
      sizes: { thumbnail: { url: 'javascript:alert(1)' } },
      thumbnailURL: '/api/media/file/fallback-thumb.webp',
      url: '/api/media/file/fallback-full.webp',
    }))
    expect(findElements(withFallback, (el) => el.type === 'img')[0]?.props.src).toBe('/api/media/file/fallback-thumb.webp')

    const withMainUrl = MediaThumbnailCell(mediaProps({ id: 3, filename: 'main.webp', url: 'https://example.com/main.webp' }))
    expect(findElements(withMainUrl, (el) => el.type === 'img')[0]?.props.src).toBe('https://example.com/main.webp')

    const missing = MediaThumbnailCell(mediaProps({ id: 4, filename: '', url: 'javascript:void(0)' }))
    expect(findElements(missing, (el) => el.type === 'img')).toHaveLength(0)
    expect(text(missing)).toBe('——')
  })

  it('orders bilingual captions by interface language, deduplicates identical text, and always links', () => {
    const enView = MediaCaptionCell(mediaProps({ id: 5, caption: '中文说明', _other_caption: 'English caption' }, { i18n: { language: 'en' } }))
    expect(text(enView)).toBe('English caption中文说明')
    expect(findElements(enView, (el) => typeof el.props.href === 'string')[0]?.props.href).toBe('/admin/collections/media/5')

    const zhView = MediaCaptionCell(mediaProps({ id: 5, caption: '中文说明', _other_caption: 'English caption' }, { i18n: { language: 'zh' } }))
    expect(text(zhView)).toBe('中文说明English caption')

    const fallbackOnly = MediaCaptionCell(mediaProps({ id: 6, caption: '仅中文', _other_caption: '  ' }, { i18n: { language: 'en' } }))
    expect(text(fallbackOnly)).toBe('仅中文')

    const identical = MediaCaptionCell(mediaProps({ id: 7, caption: 'Same', _other_caption: 'Same' }, { i18n: { language: 'zh' } }))
    expect(text(identical)).toBe('Same')

    const blank = MediaCaptionCell(mediaProps({ id: 8, caption: '', _other_caption: null }))
    expect(text(blank)).toBe('—')
    expect(findElements(blank, (el) => typeof el.props.href === 'string')[0]?.props.href).toBe('/admin/collections/media/8')
  })

  it('renders localized section pills, ignores unknown entries, and shows Unused when empty', () => {
    const usedZh = MediaUsedInCell(mediaProps({ id: 9 }, { cellData: ['artworks', 'unknownSection', 'aboutPage'], i18n: { language: 'zh' } }))
    expect(text(usedZh)).toBe('作品简介设置')
    expect(findElements(usedZh, (el) => el.props['data-media-section'] === 'unknownSection')).toHaveLength(0)

    const usedEn = MediaUsedInCell(mediaProps({ id: 9, usedIn: ['exhibitions', 'homePage'] }, { i18n: { language: 'en' } }))
    expect(text(usedEn)).toBe('ExhibitionsHome Page')

    expect(text(MediaUsedInCell(mediaProps({ id: 10 }, { cellData: [], i18n: { language: 'en' } })))).toBe('Unused')
    expect(text(MediaUsedInCell(mediaProps({ id: 10 }, { cellData: [], i18n: { language: 'zh' } })))).toBe('未使用')
  })
})

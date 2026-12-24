import { describe, expect, it } from 'vitest'
import {
  entryTypes, listWorks, paramsFromUrl, positivePage, queryString, searchEntries, searchText,
  timelineEntries, timelineReturnQuery, timelineTypes, validSearchText, values, yearMatches, yearParam,
} from '../../src/lib/content/queries'
import { entryHref, type ArchiveEntry } from '../../src/lib/content/types'
import { pageMetadata, typeLabel } from '../../src/lib/content/metadata'

const works: ArchiveEntry[] = [
  { type: 'artwork', slug: 'arabesque', title: 'Zinc', date: '1989', genre: ['figure'], medium: ['oil'], support: ['canvas'], size: 's', area: 2, images: [] },
  { type: 'artwork', slug: 'blue', title: 'Blue', date: '1989', genre: ['abstract'], medium: ['oil'], support: ['paper'], size: 'm', area: 2, images: [] },
  { type: 'artwork', slug: 'circle', title: 'Blue', date: '1992-01', genre: ['abstract'], medium: ['ink'], support: ['paper'], size: 'l', area: 4, images: [] },
  { type: 'artwork', slug: 'unknown', title: 'Unknown', date: '', images: [] },
]
const biography: ArchiveEntry = { type: 'biography', slug: 'born', title: 'Blue', date: '1943', images: [] }
const exhibition: ArchiveEntry = { type: 'exhibition', slug: 'survey', title: 'Survey', date: '2001', summary: 'Blue archive', images: [] }
const article: ArchiveEntry = { type: 'article', slug: 'review', title: 'Review', date: '2001', author: 'Blue Curator', images: [] }
const archive = [...works, biography, exhibition, article]
const slugs = (entries: ArchiveEntry[]) => entries.map(({ slug }) => slug)

describe('archive URL state', () => {
  it('round-trips multiple and comma-separated filters', () => {
    const params = paramsFromUrl(new URL('https://example.test/?genre=figure,abstract&genre=figure&from=1989&page=2&empty='))
    expect(values(params, 'genre')).toEqual(['figure', 'abstract'])
    expect(values({ genre: 'figure' }, 'genre')).toEqual(['figure'])
    expect(values(params, 'empty')).toEqual([])
    expect(values(params, 'missing')).toEqual([])
    expect(queryString(params, { page: undefined, sort: 'date-asc' })).toBe('?genre=figure%2Cabstract&genre=figure&from=1989&sort=date-asc')
    expect(queryString({})).toBe('')
    expect(queryString({ q: 'red, blue' })).toBe('?q=red%2C+blue')
    expect(searchText(paramsFromUrl(new URL('https://example.test/?q=red%2C+blue&q=green')))).toBe('red, blue')
    expect(searchText({ q: '   red  ' })).toBe('red')
    expect(searchText({})).toBe('')
  })

  it.each([['0', 0], ['-1', 0], ['1.2', 0], ['99999999999999999', 0], ['02', 2], [undefined, 1]])(
    'parses page %s as %s', (page, expected) => expect(positivePage({ page })).toBe(expected),
  )

  it('matches year ranges and handles undated work', () => {
    expect(yearParam({ from: 'bad' }, 'from')).toBeUndefined()
    expect(yearParam({ from: '1989' }, 'from')).toBe(1989)
    expect(yearMatches('', {})).toBe(true)
    expect(yearMatches('', { from: '1980' })).toBe(false)
    expect(yearMatches('1989-01', { from: '1990' })).toBe(false)
    expect(yearMatches('1989-01', { from: '1989' })).toBe(true)
    expect(yearMatches('1989-01', { to: '1989' })).toBe(true)
    expect(yearMatches('1992', { to: '1989' })).toBe(false)
  })
})

it('applies OR within a facet, AND across facets and supports every sort', () => {
  expect(slugs(listWorks(archive, { genre: ['figure', 'abstract'], medium: 'oil', support: 'paper', size: 'm' }, 'en'))).toEqual(['blue'])
  expect(slugs(listWorks(archive, { size: 'unknown' }, 'en'))).toEqual(['unknown'])
  expect(slugs(listWorks(archive, {}, 'en'))).toEqual(['circle', 'arabesque', 'blue', 'unknown'])
  expect(slugs(listWorks(archive, { sort: 'date-asc' }, 'en'))).toEqual(['unknown', 'arabesque', 'blue', 'circle'])
  expect(slugs(listWorks(archive, { sort: 'title-asc' }, 'en'))).toEqual(['blue', 'circle', 'unknown', 'arabesque'])
  expect(slugs(listWorks(archive, { sort: 'size-asc' }, 'en'))).toEqual(['unknown', 'arabesque', 'blue', 'circle'])
  expect(slugs(listWorks(archive, { sort: 'size-desc' }, 'en'))).toEqual(['circle', 'arabesque', 'blue', 'unknown'])
})

it('searches title, summary and author and omits biography', () => {
  expect(validSearchText('余友')).toBe(true)
  expect(validSearchText('余')).toBe(false)
  expect(validSearchText('余'.repeat(81))).toBe(false)
  expect(slugs(searchEntries(archive, 'BLUE', 'en'))).toEqual(['blue', 'circle', 'survey', 'review'])
})

it('aggregates the selected timeline types and produces locale-specific canonical paths', () => {
  expect(timelineTypes({})).toEqual(['biography'])
  expect(timelineTypes({ types: [...entryTypes, 'bad'] })).toEqual(entryTypes)
  expect(slugs(timelineEntries(archive, { types: 'artwork,article,exhibition', from: '1990' }))).toEqual(['review', 'survey', 'circle'])
  expect(entryHref('en', biography)).toBe('/en/timeline#born')
  expect(entryHref('zh', exhibition)).toBe('/zh/exhibitions/survey')
  expect(typeLabel('zh', 'Works', '作品')).toBe('作品')
  expect(typeLabel('en', 'Works', '作品')).toBe('Works')
  expect(pageMetadata('en', '/works', 'Works')).toMatchObject({ alternates: { languages: { en: expect.stringMatching(/\/en\/works$/) } } })
  expect(pageMetadata('zh', '/works', '作品', '档案', {
    ...works[0], images: [{ url: '/art.webp', width: 80, height: 120, alt: '画' }],
  })).toMatchObject({ description: '档案', openGraph: { images: [{ alt: '画' }] } })
})

describe('timelineReturnQuery', () => {
  const fallback = { types: 'article' }
  it('keeps the filters of the timeline the visitor came from', () => {
    expect(timelineReturnQuery('types=article&articleKind=news&brief=off', fallback))
      .toBe('?types=article&articleKind=news&brief=off')
    expect(timelineReturnQuery('from=1980&to=1989&types=biography%2Cexhibition', fallback))
      .toBe('?types=biography%2Cexhibition&from=1980&to=1989')
  })
  it('uses the fallback without context and ignores anything that is not a timeline filter', () => {
    expect(timelineReturnQuery(undefined, fallback)).toBe('?types=article')
    expect(timelineReturnQuery('redirect=https://example.test&types=%3Cscript%3E', fallback)).toBe('?types=article')
    expect(timelineReturnQuery(['types=a'], fallback)).toBe('?types=article')
  })
})

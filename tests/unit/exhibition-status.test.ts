import { describe, expect, it } from 'vitest'
import { exhibitionPeriod, exhibitionState, studioToday } from '../../src/lib/content/exhibition-status'

const today = '2026-06-15'
const published = { status: 'published' }

describe('exhibitionState', () => {
  it('keeps a draft a draft, whatever its dates say', () => {
    expect(exhibitionState({ status: 'draft', startDate: '2026-01-01', endDate: '2026-02-01' }, today)).toBe('draft')
    expect(exhibitionState({ status: null, startDate: '2027-01-01' }, today)).toBe('draft')
  })

  it('says upcoming before the start, on view during the run and ended after it', () => {
    expect(exhibitionState({ ...published, startDate: '2026-06-16', endDate: '2026-07-01' }, today)).toBe('upcoming')
    expect(exhibitionState({ ...published, startDate: '2026-06-01', endDate: '2026-07-01' }, today)).toBe('ongoing')
    expect(exhibitionState({ ...published, startDate: '2026-05-01', endDate: '2026-06-14' }, today)).toBe('ended')
  })

  it('counts the first and the last day as on view', () => {
    expect(exhibitionState({ ...published, startDate: today, endDate: '2026-07-01' }, today)).toBe('ongoing')
    expect(exhibitionState({ ...published, startDate: '2026-05-01', endDate: today }, today)).toBe('ongoing')
  })

  it('reads stored timestamps by their day', () => {
    expect(exhibitionState({ ...published, startDate: '2026-06-16T00:00:00.000Z' }, today)).toBe('upcoming')
    expect(exhibitionState({ ...published, startDate: '2026-06-15T00:00:00.000Z', endDate: '2026-06-15T00:00:00.000Z' }, today)).toBe('ongoing')
  })

  it('handles a missing start or end', () => {
    expect(exhibitionState({ ...published, startDate: '2026-01-01' }, today)).toBe('ongoing')
    expect(exhibitionState({ ...published, startDate: '2026-07-01' }, today)).toBe('upcoming')
    expect(exhibitionState({ ...published, endDate: '2026-07-01' }, today)).toBe('ongoing')
    expect(exhibitionState({ ...published, endDate: '2026-01-01' }, today)).toBe('ended')
    expect(exhibitionState(published, today)).toBe('published')
  })
})

describe('exhibitionPeriod', () => {
  it('shows both days, or one day with an open end', () => {
    expect(exhibitionPeriod({ startDate: '2026-01-02T00:00:00.000Z', endDate: '2026-03-04T00:00:00.000Z' })).toBe('2026-01-02 – 2026-03-04')
    expect(exhibitionPeriod({ startDate: '2026-01-02' })).toBe('2026-01-02 –')
    expect(exhibitionPeriod({ endDate: '2026-03-04' })).toBe('– 2026-03-04')
    expect(exhibitionPeriod({})).toBe('')
  })
})

describe('studioToday', () => {
  it('uses the date in Shanghai', () => {
    expect(studioToday(new Date('2026-06-15T15:59:00Z'))).toBe('2026-06-15')
    expect(studioToday(new Date('2026-06-15T16:00:00Z'))).toBe('2026-06-16')
  })
})

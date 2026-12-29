export type ExhibitionState = 'upcoming' | 'ongoing' | 'ended' | 'tbc'

type Period = { status?: string | null; startDate?: string | null; endDate?: string | null }

const day = (value?: string | null) => value?.slice(0, 10) || undefined

/** Today as YYYY-MM-DD at the studio (Shanghai), the way the site cuts stored dates down to the day. */
export function studioToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now)
}

/**
 * Date-only display state, independent of publication. An open interval follows its known boundary;
 * only a record with neither date is awaiting dates. Nothing is stored.
 */
export function exhibitionState({ startDate, endDate }: Period, today: string): ExhibitionState {
  const start = day(startDate)
  const end = day(endDate)
  if (!start && !end) return 'tbc'
  if (start && start > today) return 'upcoming'
  if (end && end < today) return 'ended'
  return 'ongoing'
}

export const exhibitionStateLabels: Record<ExhibitionState, { en: string; zh: string }> = {
  upcoming: { en: 'Upcoming', zh: '即将展出' },
  ongoing: { en: 'Now on', zh: '展出中' },
  ended: { en: 'Ended', zh: '已结束' },
  tbc: { en: 'Date TBC', zh: '日期待定' },
}

/** "2026-01-02 – 2026-03-04", or one date with an open end. */
export function exhibitionPeriod({ startDate, endDate }: Period): string {
  const start = day(startDate)
  const end = day(endDate)
  if (start && end) return `${start} – ${end}`
  return start ? `${start} –` : end ? `– ${end}` : ''
}

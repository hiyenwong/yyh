export type ExhibitionState = 'draft' | 'upcoming' | 'ongoing' | 'ended' | 'published'

type Period = { status?: string | null; startDate?: string | null; endDate?: string | null }

const day = (value?: string | null) => value?.slice(0, 10) || undefined

/** Today as YYYY-MM-DD at the studio (Shanghai), the way the site cuts stored dates down to the day. */
export function studioToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now)
}

/**
 * Where an exhibition stands, worked out from its dates; nothing is stored. A draft stays a draft. A published
 * exhibition without any date has no period yet. An open end means it is still running once it has started.
 */
export function exhibitionState({ status, startDate, endDate }: Period, today: string): ExhibitionState {
  if (status !== 'published') return 'draft'
  const start = day(startDate)
  const end = day(endDate)
  if (!start && !end) return 'published'
  if (start && start > today) return 'upcoming'
  if (end && end < today) return 'ended'
  return 'ongoing'
}

export const exhibitionStateLabels: Record<ExhibitionState, { en: string; zh: string }> = {
  draft: { en: 'Draft', zh: '草稿' },
  upcoming: { en: 'Upcoming', zh: '未开始' },
  ongoing: { en: 'On view', zh: '展览中' },
  ended: { en: 'Ended', zh: '已结束' },
  published: { en: 'Published', zh: '已发布' },
}

/** "2026-01-02 – 2026-03-04", or one date with an open end. */
export function exhibitionPeriod({ startDate, endDate }: Period): string {
  const start = day(startDate)
  const end = day(endDate)
  if (start && end) return `${start} – ${end}`
  return start ? `${start} –` : end ? `– ${end}` : ''
}

import { adminMessage } from '../../i18n/admin'
import { formatPublishedAt } from '../../lib/content/dates'
import type { LanguageStatus, SharedKind, SharedOption } from '../../lib/content/languages'

type Change = { kind: SharedKind; options?: SharedOption[] }

export type SharedChangeRow = {
  key: string
  label: string
  before: string | null
  after: string | null
}

const MAX_LENGTH = 80
const PUBLISHED_AT_PATHS = new Set(['publishedAt', 'publishedAtPrecision'])
const PUBLISHED_AT_LABEL = { en: 'Published At', zh: '发布日期' } as const
const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
const twoDigits = (value: number) => String(value).padStart(2, '0')
const asOptionalString = (value: unknown): string | null => (typeof value === 'string' ? value : null)

// Dates read like the date picker of the page: month, day, year.
function dateText(value: unknown): string {
  const date = new Date(String(value))
  if (Number.isNaN(date.getTime())) return String(value)
  return `${twoDigits(date.getMonth() + 1)}/${twoDigits(date.getDate())}/${date.getFullYear()}`
}

// How a shared value reads in the list of shared changes. Only a value that is really empty reads as "not set".
// Images, relations, lists and anything else that is not plain text give null, so the list shows the field name alone.
export function sharedValueText(ui: string, { kind, options }: Change, value: unknown, notSet: string): string | null {
  if (isEmpty(value)) return notSet
  if (kind === 'name') return null
  if (kind === 'date') return dateText(value)
  if (kind === 'select') {
    const match = options?.find((option) => option.value === value)
    return match ? adminMessage(ui, match.label.en, match.label.zh) : String(value)
  }
  if (typeof value === 'string') return value.length > MAX_LENGTH ? `${value.slice(0, MAX_LENGTH - 1)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

// HIY-53 Design Spec §4: merge publishedAt and publishedAtPrecision into one row at the first
// occurrence position, compare UTC precision-formatted display values, and omit identical displays.
export function sharedChangeRows(
  ui: string,
  status: Pick<LanguageStatus, 'sharedChanges' | 'shared' | 'draft'>,
  notSet: string,
): SharedChangeRow[] {
  const rows: SharedChangeRow[] = []
  let mergedPublishedAt = false

  for (const change of status.sharedChanges) {
    if (PUBLISHED_AT_PATHS.has(change.path)) {
      if (mergedPublishedAt) continue
      mergedPublishedAt = true
      const before = formatPublishedAt(
        asOptionalString(status.shared.publishedAt),
        asOptionalString(status.shared.publishedAtPrecision),
      ) ?? notSet
      const after = formatPublishedAt(
        asOptionalString(status.draft.publishedAt),
        asOptionalString(status.draft.publishedAtPrecision),
      ) ?? notSet
      if (before === after) continue
      rows.push({
        key: 'publishedAt',
        label: adminMessage(ui, PUBLISHED_AT_LABEL.en, PUBLISHED_AT_LABEL.zh),
        before,
        after,
      })
      continue
    }

    rows.push({
      key: change.path,
      label: adminMessage(ui, change.label.en, change.label.zh),
      before: sharedValueText(ui, change, status.shared[change.path], notSet),
      after: sharedValueText(ui, change, status.draft[change.path], notSet),
    })
  }

  return rows
}

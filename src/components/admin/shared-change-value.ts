import { adminMessage } from '../../i18n/admin'
import type { SharedKind, SharedOption } from '../../lib/content/languages'

type Change = { kind: SharedKind; options?: SharedOption[] }

const MAX_LENGTH = 80
const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
const twoDigits = (value: number) => String(value).padStart(2, '0')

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

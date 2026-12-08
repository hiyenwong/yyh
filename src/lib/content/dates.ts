export function deriveYear(value: string): number {
  return Number(value.slice(0, 4))
}

export function validDate(value: string, precision: string): boolean {
  const lengths = { year: 4, month: 7, day: 10 }
  if (precision !== 'year' && precision !== 'month' && precision !== 'day') return false
  if (value.length !== lengths[precision] || !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value)) return false
  const date = value.length === 4 ? `${value}-01-01` : value.length === 7 ? `${value}-01` : value
  const parsed = new Date(date + 'T00:00:00.000Z')
  return deriveYear(value) > 0 && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date)
}

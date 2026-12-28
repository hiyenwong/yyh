// How a shared value reads in the list of shared changes. An empty value reads as "not set".
export function sharedValueText(ui: string, value: unknown, notSet: string): string {
  if (value === null || value === undefined || value === '') return notSet
  if (typeof value === 'string') return value.length > 80 ? `${value.slice(0, 79)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.length ? value.map((item) => sharedValueText(ui, item, notSet)).join(', ') : notSet
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['filename', 'title', 'name', 'id']) {
      if (typeof record[key] === 'string' || typeof record[key] === 'number') return String(record[key])
    }
  }
  return notSet
}

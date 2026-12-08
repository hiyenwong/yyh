import type { Field } from 'payload'

export const dateFields: Field[] = [
  { name: 'dateValue', type: 'text' },
  { name: 'datePrecision', type: 'select', options: ['day', 'month', 'year'] },
  { name: 'year', type: 'number', index: true, admin: { readOnly: true } },
]

import type { Field } from 'payload'
import { adminLabel, adminOption } from '../i18n/admin'

export const dateFields: Field[] = [
  { name: 'dateValue', label: adminLabel('Date Value', '日期'), type: 'text' },
  { name: 'datePrecision', label: adminLabel('Date Precision', '日期精度'), type: 'select', options: [adminOption('day', 'Day', '精确到日'), adminOption('month', 'Month', '精确到月'), adminOption('year', 'Year', '精确到年')] },
  { name: 'year', label: adminLabel('Year', '年份'), type: 'number', index: true, admin: { readOnly: true } },
]

import type { CollectionBeforeChangeHook, Field } from 'payload'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { deriveYear, validDate } from '../lib/content/dates'
import { failField } from './publishing'

export const checkDate: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  const { dateValue, datePrecision } = { ...originalDoc, ...data }
  if (!dateValue && !datePrecision) return { ...data, year: null }
  if (typeof dateValue !== 'string' || !validDate(dateValue, datePrecision)) {
    failField(req, 'dateValue', adminMessage(req.i18n.language, 'Enter a valid date that matches the selected precision.', '请输入与所选精度相符的有效日期。'))
  }
  return { ...data, year: deriveYear(dateValue) }
}

export const dateFields: Field[] = [
  { name: 'dateValue', label: adminLabel('Date Value', '日期'), type: 'text' },
  { name: 'datePrecision', label: adminLabel('Date Precision', '日期精度'), type: 'select', options: [adminOption('day', 'Day', '精确到日'), adminOption('month', 'Month', '精确到月'), adminOption('year', 'Year', '精确到年')] },
  { name: 'year', label: adminLabel('Year', '年份'), type: 'number', index: true, admin: { readOnly: true } },
]

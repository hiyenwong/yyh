import type { CollectionBeforeChangeHook, Field } from 'payload'
import { adminLabel, adminMessage, adminOption } from '../i18n/admin'
import { isDatePrecision, type DatePrecision } from '../lib/content/dates'
import { parseServerPublishedAt } from '../lib/content/published-at'
import { failField } from './publishing'
import { retiredAdmin } from './retired'

const publishedAtLabel = adminLabel('Published At', '发布日期')

const hasOwn = (obj: unknown, key: string): boolean =>
  typeof obj === 'object' && obj !== null && Object.prototype.hasOwnProperty.call(obj, key)

const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === ''

// HIY-53 §7.2 / §7.5 / §7.7: validates publishedAt & publishedAtPrecision on both draft and published saves.
// Payload skips field validate() on drafts, so this runs in collection beforeChange and throws ValidationError
// with path 'publishedAt' and the bilingual human label so the toast displays "Published At" / "发布日期".
export const checkPublishedAt: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  if (!data) return data
  const hasDateInData = hasOwn(data, 'publishedAt')
  const hasPrecisionInData = hasOwn(data, 'publishedAtPrecision')

  const rawDate = hasDateInData ? data.publishedAt : originalDoc?.publishedAt
  const rawPrecision = hasPrecisionInData ? data.publishedAtPrecision : originalDoc?.publishedAtPrecision
  const language = req.i18n.language

  if (!isEmpty(rawPrecision) && !isDatePrecision(rawPrecision)) {
    failField(
      req,
      'publishedAt',
      adminMessage(language, 'Choose a valid date precision.', '请选择有效的日期精度。'),
      publishedAtLabel,
    )
  }

  // Empty publishedAt always clears publishedAtPrecision to null (§7.5).
  if (isEmpty(rawDate)) {
    if (!hasDateInData && !hasPrecisionInData && isEmpty(originalDoc?.publishedAtPrecision)) {
      return data
    }
    return {
      ...data,
      ...(hasDateInData && { publishedAt: null }),
      publishedAtPrecision: null,
    }
  }

  // Legacy records (publishedAtPrecision: null) are treated as 'day' without backfilling.
  // When API sends publishedAt without publishedAtPrecision, validate against existing stored precision.
  const effectivePrecision: DatePrecision = isDatePrecision(rawPrecision) ? rawPrecision : 'day'
  const parsed = parseServerPublishedAt(rawDate, effectivePrecision, language)
  if (!parsed.ok) {
    failField(req, 'publishedAt', parsed.message, publishedAtLabel)
  }

  // Preserve the exact original timestamp (including legacy 12:00Z values) when neither the UTC date
  // nor the stored precision changed, preventing spurious "newer draft" states (§7.5).
  const originalDate = typeof originalDoc?.publishedAt === 'string' ? originalDoc.publishedAt : null
  const originalPrecision = isDatePrecision(originalDoc?.publishedAtPrecision) ? originalDoc.publishedAtPrecision : null
  const nextPrecision = isDatePrecision(rawPrecision) ? rawPrecision : null
  const unchangedFromOriginal =
    originalDate !== null
    && originalDate.slice(0, 10) === parsed.utcDate
    && originalPrecision === nextPrecision

  const storedDate = unchangedFromOriginal ? originalDate : parsed.value

  return {
    ...data,
    ...(hasDateInData || storedDate !== originalDate ? { publishedAt: storedDate } : {}),
    ...(hasPrecisionInData ? { publishedAtPrecision: nextPrecision } : {}),
  }
}

export const publishedAtFields: Field[] = [
  {
    name: 'publishedAt',
    label: publishedAtLabel,
    type: 'date',
    index: true,
    admin: {
      disableBulkEdit: true,
      components: {
        Field: '/components/admin/PublishedAtField#PublishedAtField',
        Cell: '/components/admin/ListCells#PublishedAtCell',
      },
    },
  },
  {
    // HARD REQ §7.1: MUST NOT set admin.hidden: true! Uses NoField so sharedFields() reads it
    // and single-language unpublish/publish preserves precision drafts.
    name: 'publishedAtPrecision',
    label: adminLabel('Date Precision', '日期精度'),
    type: 'select',
    options: [
      adminOption('year', 'Year', '精确到年'),
      adminOption('month', 'Year and month', '精确到月'),
      adminOption('day', 'Full date', '完整日期'),
    ],
    admin: { ...retiredAdmin },
  },
]

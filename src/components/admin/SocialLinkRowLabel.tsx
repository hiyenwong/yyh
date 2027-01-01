'use client'

import { useFormFields, useRowLabel, useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import styles from './social-link-row-label.module.css'

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

// The heading of a social-link row: the field's name and the row number, plus a reminder when the
// Chinese name is filled and the English one is not. The row keeps both languages, so the reminder
// stays on the row whatever the editor does with the row itself, and saving is never stopped by it.
export function SocialLinkRowLabel() {
  const { path, rowNumber } = useRowLabel()
  const { i18n } = useTranslation()
  // The copy subscribes to the row's own fields: typing a name updates the heading at once.
  // useRowLabel's path is the row's own path, such as "socialLinks.0".
  const row = useFormFields(([fields]) => ({
    label: fields[`${path}.label`]?.value as unknown,
    other: fields[`${path}._other_label`]?.value as unknown,
  }))
  const ui = i18n.language
  const number = String((rowNumber ?? 0) + 1).padStart(2, '0')
  const needsEnglish = Boolean(text(row?.label) && !text(row?.other))
  return (
    <span className={styles.label} data-social-link-row-label>
      <span className={styles.title}>
        {adminMessage(ui, `Social Link ${number}`, `社交链接 ${number}`)}
      </span>
      {needsEnglish && (
        <span className={styles.missing} role="status">
          {adminMessage(ui, 'Needs English label', '缺英文名称')}
        </span>
      )}
    </span>
  )
}

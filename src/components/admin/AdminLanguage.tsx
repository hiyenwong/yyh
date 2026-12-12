'use client'

import { useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import styles from './admin-language.module.css'

export function AdminLanguage() {
  const { i18n, languageOptions, switchLanguage } = useTranslation()
  const label = adminMessage(i18n.language, 'Interface language', '界面语言')

  return <label className={styles.selector} title={label}>
    <span className={styles.label}>{label}</span>
    <select aria-label={label} value={i18n.language} onChange={(event) => {
      const language = languageOptions.find(({ value }) => value === event.currentTarget.value)
      if (language) void switchLanguage?.(language.value)
    }}>
      {languageOptions.map(({ label: optionLabel, value }) => <option key={value} value={value} lang={value}>{optionLabel}</option>)}
    </select>
  </label>
}

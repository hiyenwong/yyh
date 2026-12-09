'use client'

import { useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import styles from './admin-language.module.css'

export function AdminLanguage() {
  const { i18n, languageOptions, switchLanguage } = useTranslation()

  return <label className={styles.selector}>
    {adminMessage(i18n.language, 'Interface language', '界面语言')}
    <select value={i18n.language} onChange={(event) => {
      const language = languageOptions.find(({ value }) => value === event.currentTarget.value)
      if (language) void switchLanguage?.(language.value)
    }}>
      {languageOptions.map(({ label, value }) => <option key={value} value={value} lang={value}>{label}</option>)}
    </select>
  </label>
}

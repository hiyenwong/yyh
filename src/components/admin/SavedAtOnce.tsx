'use client'

import { useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import styles from './language-status.module.css'

// These pages have no drafts, so what is saved is public at once, in both languages.
export function SavedAtOnce() {
  const { i18n: { language } } = useTranslation()
  return <p className={`${styles.immediate} yyh-immediate`} role="note">
    {adminMessage(language, 'No drafts here: saving makes the Chinese and the English public at once.', '这里没有草稿：保存后，中文和英文立即公开。')}
  </p>
}

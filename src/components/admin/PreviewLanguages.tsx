'use client'

import { useLivePreviewContext, useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import { previewInLanguage } from '../../lib/content/preview-language'
import styles from './language-pair.module.css'

// One preview button for each language, in place of the single one.
export function PreviewLanguages() {
  const { previewURL } = useLivePreviewContext()
  const { i18n } = useTranslation()
  if (!previewURL) return null
  const ui = i18n.language
  return <span className={`${styles.previews} yyh-previews`}>
    {(['zh', 'en'] as const).map((language) => <a key={language} id={`preview-${language}`} className={`${styles.preview} yyh-preview`} href={previewInLanguage(previewURL, language)} target="_blank" rel="noreferrer">
      {language === 'zh' ? adminMessage(ui, 'Preview Chinese', '预览中文') : adminMessage(ui, 'Preview English', '预览英文')}
    </a>)}
  </span>
}

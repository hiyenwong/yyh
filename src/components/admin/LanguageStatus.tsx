'use client'

import { toast, useLocale, useTranslation } from '@payloadcms/ui'
import { useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { asLanguage, otherLanguage, type Language, type LanguageStatus as Status } from '../../lib/content/languages'
import styles from './language-status.module.css'
import { useLanguageStatus } from './useLanguageStatus'

export function languageName(ui: string, language: Language): string {
  return language === 'zh' ? adminMessage(ui, 'Chinese', '中文') : adminMessage(ui, 'English', '英文')
}

export function describe(ui: string, { isPublished, hasChanges, missing }: Status['languages'][Language]): string {
  const state = isPublished
    ? hasChanges ? adminMessage(ui, 'published, newer draft', '已发布，有新草稿') : adminMessage(ui, 'published', '已发布')
    : adminMessage(ui, 'not published', '未发布')
  if (!missing.length) return state
  const names = missing.map(({ label }) => adminMessage(ui, label.en, label.zh))
  return adminMessage(ui, `${state}, needs ${names.join(', ')}`, `${state}，缺${names.join('、')}`)
}

export function LanguageStatus() {
  const { i18n: { language: ui } } = useTranslation()
  const editing = asLanguage(useLocale().code)
  const { status, hasFailed, base, load } = useLanguageStatus()
  const [isConfirming, setIsConfirming] = useState(false)

  if (hasFailed) return <p className={styles.review}>{adminMessage(ui, 'The language status could not be loaded. Reload the page.', '无法读取两种语言的状态，请刷新页面。')}</p>
  if (!status) return null

  const confirmTranslation = async () => {
    setIsConfirming(true)
    try {
      const response = await fetch(`${base}/translation-reviewed`, { method: 'POST', credentials: 'include' })
      if (!response.ok) throw new Error(`Translation review returned ${response.status}`)
      await load()
    } catch (error) {
      console.error(error)
      toast.error(adminMessage(ui, 'The change could not be saved. Try again.', '没有保存成功，请重试。'))
    } finally {
      setIsConfirming(false)
    }
  }
  const translation = languageName(ui, otherLanguage(status.baseLocale))

  return <div className={styles.status}>
    <ul>
      {(['zh', 'en'] as const).map((language) => <li key={language} data-published={status.languages[language].isPublished || undefined} aria-current={language === editing || undefined}>
        <strong>{languageName(ui, language)}</strong> {describe(ui, status.languages[language])}
      </li>)}
    </ul>
    {status.needsReview && <p className={styles.review}>
      {adminMessage(ui, `${translation} needs review: the original has changed.`, `${translation}待复核：原文已修改。`)}{' '}
      <button type="button" onClick={confirmTranslation} disabled={isConfirming}>{adminMessage(ui, 'Translation is still valid', '译文仍有效')}</button>
    </p>}
  </div>
}

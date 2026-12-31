'use client'

import { Banner, useDocumentInfo, useLocale, useTranslation } from '@payloadcms/ui'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { operationNoticeEvent, type OperationNotice } from './operation-notice'
import styles from './language-pair.module.css'

// Chinese and English are edited side by side, so the form holds the Chinese text and the page
// has no language to switch. A link to the English page opens the Chinese one instead.
export function LanguagePair() {
  const locale = useLocale().code
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const { collectionSlug, globalSlug, id, savedDocumentData, setUnpublishedVersionCount, unpublishedVersionCount, hasSavePermission } = useDocumentInfo()
  const { i18n } = useTranslation()
  const [notice, setNotice] = useState<OperationNotice>()
  const target = `${collectionSlug ?? globalSlug}/${id ?? 'new'}`
  useEffect(() => {
    const receive = (event: Event) => {
      const next = (event as CustomEvent<OperationNotice>).detail
      if (next.target === target) setNotice(next)
    }
    window.addEventListener(operationNoticeEvent, receive)
    return () => window.removeEventListener(operationNoticeEvent, receive)
  }, [target])
  const hasUnpublished = Boolean((savedDocumentData as Record<string, unknown> | undefined)?._pairUnpublished)
  useEffect(() => {
    // The publish button resets the count to 0 once the save is answered, so this also runs after that.
    if (hasSavePermission && hasUnpublished && unpublishedVersionCount < 1) setUnpublishedVersionCount(1)
  }, [hasSavePermission, hasUnpublished, unpublishedVersionCount, setUnpublishedVersionCount])
  useEffect(() => {
    if (locale === 'zh') return
    // Payload listens on document even when the form is hidden. Stop save before it reaches that listener.
    const stopSave = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', stopSave, true)
    return () => window.removeEventListener('keydown', stopSave, true)
  }, [locale])
  useEffect(() => {
    if (locale === 'zh') return
    const next = new URLSearchParams(search)
    next.set('locale', 'zh')
    router.replace(`${pathname}?${next}`)
  }, [locale, pathname, router, search])
  // While the page is still in English the form holds English text that would be taken for Chinese, so the form
  // stays hidden (narrow-admin.css) until the Chinese page has replaced it. Its layout is kept, and nothing is said.
  const shown = notice?.target === target ? notice : undefined
  const ui = i18n.language
  return <>
    <span className={styles.layout} data-language-switching={locale === 'zh' ? undefined : ''} hidden />
    {shown && <div role={shown.kind === 'success' ? 'status' : 'alert'} data-operation-notice className={styles.notice}>
      <Banner type={shown.kind === 'partial-conflict' ? 'warning' : shown.kind}>
        <strong>{shown.kind === 'partial-conflict' ? adminMessage(ui, 'Partially completed', '部分操作完成')
          : shown.kind === 'success' ? adminMessage(ui, 'Published English.', '已发布英文。') : adminMessage(ui, 'Publishing failed', '发布失败')}</strong>
        {shown.kind === 'partial-conflict' && <p>{adminMessage(ui,
          'Chinese draft saved. English was not published due to a publishing conflict. Review the conflict details, then retry publishing in English.',
          '中文草稿已保存；英文未发布：存在发布冲突。请查看冲突详情后重试英文发布。')}</p>}
        {shown.detail && <p>{shown.detail}</p>}
      </Banner>
    </div>}
  </>
}

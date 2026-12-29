'use client'

import { useDocumentInfo, useLocale } from '@payloadcms/ui'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect } from 'react'
import styles from './language-pair.module.css'

// Chinese and English are edited side by side, so the form holds the Chinese text and the page
// has no language to switch. A link to the English page opens the Chinese one instead.
export function LanguagePair() {
  const locale = useLocale().code
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const { savedDocumentData, setUnpublishedVersionCount, unpublishedVersionCount } = useDocumentInfo()
  const hasUnpublished = Boolean((savedDocumentData as Record<string, unknown> | undefined)?._pairUnpublished)
  useEffect(() => {
    // The publish button resets the count to 0 once the save is answered, so this also runs after that.
    if (hasUnpublished && unpublishedVersionCount < 1) setUnpublishedVersionCount(1)
  }, [hasUnpublished, unpublishedVersionCount, setUnpublishedVersionCount])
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
  return <span className={styles.layout} data-language-switching={locale === 'zh' ? undefined : ''} hidden />
}

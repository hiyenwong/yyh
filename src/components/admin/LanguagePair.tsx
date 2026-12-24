'use client'

import { useLocale } from '@payloadcms/ui'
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
  useEffect(() => {
    if (locale === 'zh') return
    const next = new URLSearchParams(search)
    next.set('locale', 'zh')
    router.replace(`${pathname}?${next}`)
  }, [locale, pathname, router, search])
  return <span className={styles.layout} hidden />
}

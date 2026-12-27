'use client'

import { useLocale } from '@payloadcms/ui'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect } from 'react'

// A list reads the language it is opened in, so the English content language would swap the Chinese
// and English columns, and a bulk edit would write into the wrong language. The columns are named by
// language and Chinese is the original, so a list is always read in Chinese. Its filters and page stay.
export function ListLanguage() {
  const locale = useLocale().code
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  useEffect(() => {
    if (locale === 'zh' && search.get('locale') === 'zh') return
    const next = new URLSearchParams(search)
    next.set('locale', 'zh')
    router.replace(`${pathname}?${next}`)
  }, [locale, pathname, router, search])
  return null
}

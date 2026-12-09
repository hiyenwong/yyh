'use client'

import { useTranslation } from '@payloadcms/ui'
import Link from 'next/link'

export function ViewWebsite() {
  const { i18n } = useTranslation()
  return i18n.language === 'zh'
    ? <Link href="/zh">查看官网</Link>
    : <Link href="/en">View Website</Link>
}

'use client'

import { useEffect, type ReactNode } from 'react'
import { useTranslation } from '@payloadcms/ui'
import { AdminLanguage } from '../AdminLanguage'
import styles from './mfa.module.css'

interface MfaAuthShellProps {
  children: ReactNode
  wide?: boolean
}

export function MfaAuthShell({ children, wide = false }: MfaAuthShellProps) {
  const { i18n } = useTranslation()
  const isZh = i18n.language === 'zh'

  useEffect(() => {
    document.title = isZh ? 'YYH Archive · 管理后台' : 'YYH Archive · Admin'
  }, [isZh])

  return (
    <div className={`${styles.shell} yyh-mfa-shell`}>
      <header className={styles.topbar}>
        <span className={styles.brand}>
          {isZh ? 'YYH Archive · 管理后台' : 'YYH Archive · Admin'}
        </span>
        <AdminLanguage />
      </header>
      <main className={styles.main}>
        <section className={`${styles.card}${wide ? ` ${styles.cardWide}` : ''}`}>
          {children}
        </section>
      </main>
    </div>
  )
}

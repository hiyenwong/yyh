'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect } from 'react'
import { errorCopy, siteName } from '../../../i18n/error-copy'
import styles from '../../../components/shell/error-page.module.css'

// Any failure below the layout (a page, its data, or a database that is briefly unavailable) lands here as a real HTTP 500.
export default function LocaleError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const locale = useParams<{ locale?: string }>().locale === 'zh' ? 'zh' : 'en'
  const copy = errorCopy[locale]
  useEffect(() => { console.error(error) }, [error])
  return (
    <section className={styles.error} data-archive-page="error" aria-labelledby="error-heading">
      <title>{`${copy.title} | ${siteName[locale]}`}</title>
      <h1 id="error-heading">{copy.title}</h1>
      <p>{copy.body}</p>
      <div className={styles.actions}>
        <button type="button" onClick={() => retry()}>{copy.retry}</button>
        <Link href={`/${locale}`}>{copy.home}</Link>
      </div>
      {error.digest && <p className={styles.reference}>{copy.reference}: {error.digest}</p>}
    </section>
  )
}

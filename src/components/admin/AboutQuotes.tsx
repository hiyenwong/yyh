'use client'

import { useConfig, useDocumentEvents, useFormFields, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useEffect, useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { selectedIds } from '../../lib/content/home-selection'
import { quoteName } from '../../lib/content/withdrawn-quotes'
import { isPublic, liveQuotes, type QuoteRecord } from './quote-requests'
import styles from './withdrawn-quotes.module.css'

const useQuotesError = () => useFormFields(([fields]) => fields.quotes?.valid === false ? fields.quotes.errorMessage : undefined)

// Why the save was refused, above the whole form: the field itself is far down the page (HIY-128).
export function AboutQuotesAlert() {
  const { i18n: { language: ui } } = useTranslation()
  const error = useQuotesError()
  if (!error) return null
  return <div className={styles.alert} role="alert">
    <strong><span aria-hidden="true">⚠ </span>{adminMessage(ui, 'Save failed', '保存失败')}</strong>
    <p>{error}</p>
  </div>
}

// Marks the selected quotes that are withdrawn but still referenced, inside the field (HIY-128).
export function WithdrawnAboutQuotes() {
  const { config: { routes: { api }, serverURL } } = useConfig()
  const { mostRecentUpdate } = useDocumentEvents()
  const { i18n: { language: ui } } = useTranslation()
  const error = useQuotesError()
  const ids = selectedIds(useFormFields(([fields]) => fields.quotes?.value))
  const key = ids.join(',')
  const [loaded, setLoaded] = useState<{ key: string; quotes: QuoteRecord[] }>()
  const [returned, setReturned] = useState(0)

  // A quote may have been republished or withdrawn in another tab.
  useEffect(() => {
    const again = () => setReturned((count) => count + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [])

  useEffect(() => {
    if (!key) return
    const request = new AbortController()
    liveQuotes(formatAdminURL({ apiRoute: api, path: '', serverURL }), key.split(',').map(Number), request.signal)
      .then((quotes) => setLoaded({ key, quotes }))
      .catch((failure: unknown) => { if (!request.signal.aborted) console.error(failure) })
    return () => request.abort()
  }, [api, serverURL, key, error, mostRecentUpdate, returned])

  if (!key || loaded?.key !== key) return null
  const records = new Map(loaded.quotes.map((quote) => [quote.id, quote]))
  const withdrawn = ids.filter((id) => {
    const record = records.get(id)
    return !record || !isPublic(record)
  })
  if (!withdrawn.length) return null
  return <div className={styles.withdrawn}>
    <ul>{withdrawn.map((id) => <li key={id}>
      <span>{quoteName(ui, id, records.get(id)?.text as never)}</span>
      <span className={styles.mark}>{adminMessage(ui, 'Unpublished · Referenced', '已撤回 · 被引用')}</span>
    </li>)}</ul>
    <p className={styles.hint}>{adminMessage(ui,
      'A referenced quote in unpublished state blocks saving this page.',
      '被引用的金句若处于撤回状态，本页无法保存。')}</p>
  </div>
}

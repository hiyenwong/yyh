'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  queryString,
  resolveOptimisticBase,
  searchCategories,
  syncOptimisticState,
  validSearchText,
  type OptimisticSyncState,
  type SearchCategory,
} from '../../lib/content/queries'
import styles from './search.module.css'

const categoryLabels: Record<'en' | 'zh', Record<SearchCategory, string>> = {
  en: {
    work: 'work',
    exhibition: 'exhibition',
    literature: 'literature',
    publication: 'publication',
    news: 'NEWS',
  },
  zh: {
    work: '作品',
    exhibition: '展览',
    literature: '文献',
    publication: '出版物',
    news: '新闻',
  },
}

export function SearchControls({
  route,
  action,
  locale,
  query,
  selected,
  back,
}: {
  route: string
  action: string
  locale: 'en' | 'zh'
  query: string
  selected: readonly SearchCategory[]
  back?: string
}) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const zh = locale === 'zh'
  const labels = categoryLabels[locale]

  const initial = [...selected]
  const syncKey = JSON.stringify({ query, selected: initial, back: back ?? '' })
  const [synced, setSynced] = useState<OptimisticSyncState<SearchCategory[]>>(() => ({
    key: syncKey,
    epoch: 0,
    pending: null,
  }))
  const latest = useRef<{ epoch: number; state: SearchCategory[] } | null>(null)
  const pendingKey = synced.pending
    ? JSON.stringify({ query, selected: synced.pending, back: back ?? '' })
    : undefined
  const currentSync = syncOptimisticState(synced, syncKey, pendingKey, syncKey)
  if (currentSync !== synced) setSynced(currentSync)
  const { epoch } = currentSync
  const draft = currentSync.pending ?? initial

  const onCategoryChange = (category: SearchCategory, checked: boolean) => {
    const base = resolveOptimisticBase(latest.current, epoch, initial)
    const next = searchCategories.filter((item) =>
      item === category ? checked : base.includes(item),
    )
    latest.current = { epoch, state: next }
    setSynced({ ...currentSync, pending: next })

    const current = inputRef.current?.value.trim() ?? ''
    if (!validSearchText(current)) return
    const nextUrl = route + queryString({
      q: current,
      in: next.length ? next : undefined,
      back,
    })
    router.push(nextUrl, { scroll: false })
  }

  return (
    <form action={action} method="get" role="search" className={styles.searchForm}>
      {back && <input type="hidden" name="back" value={back} />}
      <div className={styles.queryRow}>
        <label htmlFor="archive-query" className={styles.fieldLabel}>
          {zh ? '搜索：' : 'Search:'}
        </label>
        <input
          ref={inputRef}
          key={`${locale}|${query}`}
          id="archive-query"
          name="q"
          type="search"
          minLength={2}
          maxLength={80}
          defaultValue={query}
          required
          className={styles.searchInput}
        />
        <button
          type="submit"
          className={styles.submitButton}
          aria-label={zh ? '搜索' : 'Search'}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="10.5" cy="10.5" r="6.75" stroke="currentColor" strokeWidth="1.6" />
            <path d="M15.6 15.6L20.5 20.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div className={styles.filterRow} role="group" aria-labelledby="search-in-label">
        <span id="search-in-label" className={styles.fieldLabel}>{zh ? '范围：' : 'In:'}</span>
        <div className={styles.checkboxGroup}>
          {searchCategories.map((category) => (
            <label key={category} className={styles.checkboxLabel}>
              <input
                type="checkbox"
                name="in"
                value={category}
                checked={draft.includes(category)}
                onChange={(event) => onCategoryChange(category, event.currentTarget.checked)}
                className={styles.checkboxInput}
              />
              <span className={styles.checkboxBox} aria-hidden="true" />
              <span className={styles.checkboxText}>{labels[category]}</span>
            </label>
          ))}
        </div>
      </div>
    </form>
  )
}

'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  decades,
  isPlainLeftClick,
  queryString,
  paramsFromUrl,
  resolveOptimisticBase,
  selectedDecade,
  selectedYearDropdown,
  syncOptimisticState,
  worksControlState,
  type OptimisticSyncState,
  type PageSize,
  type SearchParams,
  type SortOption,
  type WorksControlState,
} from '../../lib/content/queries'
import { WorksPagination } from './WorksPagination'
import styles from './archive.module.css'

type Term = { slug: string; name: string }

export type { WorksControlState } from '../../lib/content/queries'

export function worksStateToSearchParams(state: WorksControlState): SearchParams {
  return {
    genre: state.genre.length ? state.genre : undefined,
    medium: state.medium.length ? state.medium : undefined,
    support: state.support.length ? state.support : undefined,
    size: state.size.length ? state.size : undefined,
    from: state.from,
    to: state.to,
    sort: state.sort === 'date-desc' ? undefined : state.sort,
    perPage: state.perPage === 20 ? undefined : String(state.perPage),
    page: state.page > 1 ? String(state.page) : undefined,
  }
}

export function WorksCatalogueShell({
  action,
  formAction,
  zh,
  initial,
  requested = initial,
  genres,
  mediums,
  supports,
  sizes,
  years,
  total,
  totalPages,
  children,
}: {
  action: string
  formAction?: string
  zh: boolean
  initial: WorksControlState
  requested?: WorksControlState
  genres: Term[]
  mediums: Term[]
  supports: Term[]
  sizes: Term[]
  years: number[]
  total: number
  totalPages: number
  children: ReactNode
}) {
  const router = useRouter()
  const shellRef = useRef<HTMLDivElement>(null)
  const syncKey = JSON.stringify(initial)
  const [synced, setSynced] = useState<OptimisticSyncState<WorksControlState>>(() => ({
    key: syncKey,
    epoch: 0,
    pending: null,
  }))
  const latest = useRef<{ epoch: number; state: WorksControlState } | null>(null)
  const currentSync = syncOptimisticState(synced, syncKey, synced.pending ? JSON.stringify(synced.pending) : undefined, JSON.stringify(requested))
  if (currentSync !== synced) setSynced(currentSync)
  const { epoch } = currentSync
  const draft = currentSync.pending ?? initial

  useEffect(() => {
    if (latest.current && latest.current.epoch !== epoch) latest.current = null
  }, [epoch])

  // Clear pending optimistic state when an external navigation targets this works route (e.g. header Works link during an in-flight RSC transition) or on browser history navigation.
  useEffect(() => {
    const acceptNavigation = (destination: URL) => {
      const state = worksControlState(paramsFromUrl(destination))
      setSynced((prev) => {
        const epoch = prev.epoch + 1
        latest.current = { epoch, state }
        return { key: prev.key, epoch, pending: state }
      })
    }
    const onPopState = () => acceptNavigation(new URL(window.location.href))

    const onDocumentClick = (event: MouseEvent) => {
      if (!isPlainLeftClick(event)) return
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(target instanceof HTMLAnchorElement)) return
      if (shellRef.current?.contains(target)) return
      if (target.target && target.target !== '_self') return
      if (target.hasAttribute('download')) return
      try {
        const destination = new URL(target.href, window.location.href)
        if (destination.origin === window.location.origin && destination.pathname === window.location.pathname) {
          acceptNavigation(destination)
        }
      } catch {
        // Ignore malformed hrefs.
      }
    }

    document.addEventListener('click', onDocumentClick, true)
    window.addEventListener('popstate', onPopState)
    return () => {
      document.removeEventListener('click', onDocumentClick, true)
      window.removeEventListener('popstate', onPopState)
    }
  }, [])

  function apply(
    updater: (current: WorksControlState) => WorksControlState,
    mode: 'filter' | 'perPage' | 'push' = 'filter',
  ) {
    const base = resolveOptimisticBase(latest.current, epoch, initial)
    const next = updater(base)
    latest.current = { epoch, state: next }
    setSynced({ key: syncKey, epoch, pending: next })
    const url = `${action}${queryString(worksStateToSearchParams(next))}`
    if (mode === 'push') {
      router.push(url)
    } else {
      router.replace(url, { scroll: mode === 'perPage' || window.matchMedia('(min-width: 1050px)').matches })
    }
  }

  function toggleFacet(facet: 'genre' | 'medium' | 'support' | 'size', slug: string) {
    apply((current) => {
      const list = current[facet]
      const updated = list.includes(slug) ? list.filter((item) => item !== slug) : [...list, slug]
      return { ...current, [facet]: updated, page: 1 }
    })
  }

  function clearFilters() {
    apply((current) => ({
      ...current,
      genre: [],
      medium: [],
      support: [],
      size: [],
      from: undefined,
      to: undefined,
      page: 1,
    }))
  }

  function toggleDecade(decade: number) {
    apply((current) => {
      const currentDecade = selectedDecade({ from: current.from, to: current.to })
      if (currentDecade === decade) {
        return { ...current, from: undefined, to: undefined, page: 1 }
      }
      return { ...current, from: String(decade), to: String(decade + 9), page: 1 }
    })
  }

  function selectYearOption(value: string) {
    apply((current) => {
      if (!value) return { ...current, from: undefined, to: undefined, page: 1 }
      if (/^\d{4}$/.test(value)) return { ...current, from: value, to: value, page: 1 }
      const match = /^(\d{4})?-(\d{4})?$/.exec(value)
      if (match) return { ...current, from: match[1] || undefined, to: match[2] || undefined, page: 1 }
      return current
    })
  }

  function chooseSort(nextSort: SortOption) {
    apply((current) => ({ ...current, sort: nextSort, page: 1 }))
  }

  function changePerPage(nextPerPage: PageSize) {
    apply((current) => ({ ...current, perPage: nextPerPage, page: 1 }), 'perPage')
  }

  function goToPage(targetPage: number) {
    apply((current) => ({ ...current, page: Math.max(1, Math.min(targetPage, Math.ceil(total / current.perPage))) }), 'push')
  }

  function toggleOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.click()
    }
  }

  const activeDecade = selectedDecade({ from: draft.from, to: draft.to })
  const yearDropdown = selectedYearDropdown({ from: draft.from, to: draft.to })
  const allActive = !draft.genre.length
    && !draft.medium.length
    && !draft.support.length
    && !draft.size.length
    && !draft.from
    && !draft.to

  const clearHref = `${action}${queryString({
    sort: draft.sort === 'date-desc' ? undefined : draft.sort,
    perPage: draft.perPage === 20 ? undefined : String(draft.perPage),
  })}`

  const sortItems: {
    id: 'date' | 'title' | 'size'
    label: string
    active: boolean
    descending?: boolean
    nextSort: SortOption
  }[] = [
    {
      id: 'date',
      label: zh ? '日期' : 'Date',
      active: draft.sort === 'date-desc' || draft.sort === 'date-asc',
      descending: draft.sort !== 'date-asc',
      nextSort: draft.sort === 'date-desc' ? 'date-asc' : 'date-desc',
    },
    {
      id: 'title',
      label: zh ? '标题' : 'Title',
      active: draft.sort === 'title-asc',
      nextSort: 'title-asc',
    },
    {
      id: 'size',
      label: zh ? '尺寸' : 'Size',
      active: draft.sort === 'size-desc' || draft.sort === 'size-asc',
      descending: draft.sort !== 'size-asc',
      nextSort: draft.sort === 'size-desc' ? 'size-asc' : 'size-desc',
    },
  ]

  const yearOptions = yearDropdown && !yearDropdown.custom && !years.includes(Number(yearDropdown.value))
    ? [Number(yearDropdown.value), ...years].sort((a, b) => b - a)
    : years

  return (
    <div ref={shellRef}>
      <div className={styles.catalogueMasthead}>
        <form
          id="works-filter"
          action={formAction ?? action}
          className={styles.catalogueFilter}
          onSubmit={(event) => event.preventDefault()}
        >
          {total === 0 && draft.perPage !== 20 && <input type="hidden" name="perPage" value={String(draft.perPage)} />}

          <div className={styles.filterHeading}>
            <span>{zh ? '作品筛选' : 'works search by'}</span>
            <Link
              href={clearHref}
              className={styles.clearFilter}
              onClick={(event) => {
                if (!isPlainLeftClick(event)) return
                event.preventDefault()
                clearFilters()
              }}
            >
              {zh ? '清除筛选' : 'Clear Filter'} <span aria-hidden="true">×</span>
            </Link>
          </div>

          <div className={styles.filterLine} role="group" aria-label={zh ? '题材与年代筛选' : 'Genre and year filters'}>
            <Link
              href={clearHref}
              className={styles.filterChip}
              aria-current={allActive ? 'true' : undefined}
              onClick={(event) => {
                if (!isPlainLeftClick(event)) return
                event.preventDefault()
                clearFilters()
              }}
            >
              {zh ? '全部' : 'All'}
            </Link>

            {genres.map(({ slug, name }) => (
              <label key={slug} className={styles.filterChip}>
                <input
                  type="checkbox"
                  name="genre"
                  value={slug}
                  checked={draft.genre.includes(slug)}
                  onChange={() => toggleFacet('genre', slug)}
                  onKeyDown={toggleOnEnter}
                />
                <span>{name}</span>
              </label>
            ))}

            {decades.map((decade) => {
              const shortDecade = String(decade).slice(-2)
              return (
                <label key={decade} className={styles.filterChip}>
                  <input
                    type="checkbox"
                    name="decade"
                    value={String(decade)}
                    checked={activeDecade === decade}
                    onChange={() => toggleDecade(decade)}
                    onKeyDown={toggleOnEnter}
                  />
                  <span>{zh ? `${shortDecade}年代` : `${shortDecade}s`}</span>
                </label>
              )
            })}

            <label className={styles.yearsSelectWrap} data-active={yearDropdown ? 'true' : undefined}>
              <span className="sr-only">{zh ? '选择年份' : 'Filter by year'}</span>
              <select
                name="year"
                aria-label={zh ? '年份' : 'Years'}
                className={styles.yearsSelect}
                value={yearDropdown?.value ?? ''}
                onChange={(event) => selectYearOption(event.target.value)}
              >
                <option value="">{zh ? '年份' : 'Years'}</option>
                {yearDropdown?.custom && (
                  <option value={yearDropdown.value}>{yearDropdown.label}</option>
                )}
                {yearOptions.map((year) => (
                  <option key={year} value={String(year)}>{year}</option>
                ))}
              </select>
            </label>
          </div>

          <div className={styles.filterLine} role="group" aria-label={zh ? '媒介、基底与尺寸筛选' : 'Medium, support and size filters'}>
            {mediums.map(({ slug, name }) => (
              <label key={slug} className={styles.filterChip}>
                <input
                  type="checkbox"
                  name="medium"
                  value={slug}
                  checked={draft.medium.includes(slug)}
                  onChange={() => toggleFacet('medium', slug)}
                  onKeyDown={toggleOnEnter}
                />
                <span>{name}</span>
              </label>
            ))}

            {supports.map(({ slug, name }) => (
              <label key={slug} className={styles.filterChip}>
                <input
                  type="checkbox"
                  name="support"
                  value={slug}
                  checked={draft.support.includes(slug)}
                  onChange={() => toggleFacet('support', slug)}
                  onKeyDown={toggleOnEnter}
                />
                <span>{name}</span>
              </label>
            ))}

            {sizes.map(({ slug, name }) => (
              <label key={slug} className={styles.filterChip}>
                <input
                  type="checkbox"
                  name="size"
                  value={slug}
                  checked={draft.size.includes(slug)}
                  onChange={() => toggleFacet('size', slug)}
                  onKeyDown={toggleOnEnter}
                />
                <span>{name}</span>
              </label>
            ))}
          </div>

          <noscript>
            {activeDecade !== undefined && <input type="hidden" name="prevDecade" value={String(activeDecade)} />}
            {yearDropdown && <input type="hidden" name="prevYear" value={yearDropdown.value} />}
            <div className={styles.noscriptRow}>
              <button
                type="submit"
                name={draft.sort !== 'date-desc' ? 'sort' : undefined}
                value={draft.sort !== 'date-desc' ? draft.sort : undefined}
              >
                {zh ? '应用筛选' : 'Apply filters'}
              </button>
            </div>
          </noscript>
        </form>

        <div className={styles.catalogueSort} role="group" aria-label={zh ? '排序' : 'Sort by'}>
          <span className={styles.sortLabel}>{zh ? '排序：' : 'Sort by:'}</span>
          {sortItems.map(({ id, label, active, descending, nextSort }) => {
            const directionText = descending === undefined
              ? undefined
              : descending
                ? (zh ? '降序' : 'descending')
                : (zh ? '升序' : 'ascending')
            return (
              <button
                key={id}
                type="submit"
                form="works-filter"
                name="sort"
                value={nextSort}
                className={styles.sortButton}
                aria-pressed={active}
                aria-label={active && directionText ? `${label} (${directionText})` : label}
                data-sort-key={id}
                data-sort-dir={active && descending !== undefined ? (descending ? 'desc' : 'asc') : undefined}
                onClick={(event) => {
                  event.preventDefault()
                  chooseSort(nextSort)
                }}
              >
                <span>{label}</span>
                {active && descending !== undefined && (
                  <span className={styles.sortArrow} aria-hidden="true">{descending ? '▼' : '▲'}</span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {children}

      <WorksPagination
        action={action}
        formAction={formAction}
        zh={zh}
        draft={draft}
        total={total}
        totalPages={draft.perPage === initial.perPage ? totalPages : Math.max(1, Math.ceil(total / draft.perPage))}
        onPageChange={goToPage}
        onPerPageChange={changePerPage}
      />
    </div>
  )
}

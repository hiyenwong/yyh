'use client'

import { useState, type MouseEvent } from 'react'
import Link from 'next/link'
import {
  isPlainLeftClick,
  pageSizes,
  paginationItems,
  queryString,
  resolveGoToPage,
  type PageSize,
} from '../../lib/content/queries'
import { worksStateToSearchParams, type WorksControlState } from './LiveFilters'
import styles from './archive.module.css'

export function WorksPagination({
  action,
  formAction,
  zh,
  draft,
  total,
  totalPages,
  onPageChange,
  onPerPageChange,
}: {
  action: string
  formAction?: string
  zh: boolean
  draft: WorksControlState
  total: number
  totalPages: number
  onPageChange: (targetPage: number) => void
  onPerPageChange: (nextPerPage: PageSize) => void
}) {
  const { page, perPage } = draft
  const [edited, setEdited] = useState<{ page: number; value: string } | null>(null)
  const jumpValue = edited && edited.page === page ? edited.value : String(page)

  function pageHref(targetPage: number): string {
    return `${action}${queryString(worksStateToSearchParams({ ...draft, page: targetPage }))}`
  }

  function handlePageLinkClick(event: MouseEvent<HTMLAnchorElement>, targetPage: number) {
    if (!isPlainLeftClick(event)) return
    event.preventDefault()
    setEdited(null)
    onPageChange(targetPage)
  }

  function handlePerPageChange(nextValue: string) {
    const nextSize: PageSize = nextValue === '40' ? 40 : nextValue === '60' ? 60 : 20
    setEdited(null)
    onPerPageChange(nextSize)
  }

  function submitJump() {
    const target = resolveGoToPage(jumpValue, totalPages)
    setEdited(null)
    if (target !== null && target !== page) onPageChange(target)
  }

  if (total === 0) {
    return (
      <nav aria-label={zh ? '分页' : 'Pagination'} className={styles.pagination}>
        <span className={styles.paginationTotal}>
          {zh ? '共 0 件作品' : 'Total 0 artworks'}
        </span>
      </nav>
    )
  }

  const items = paginationItems(page, totalPages)

  return (
    <nav aria-label={zh ? '分页' : 'Pagination'} className={styles.pagination}>
      <span className={styles.paginationTotal}>
        {zh ? `共 ${total} 件作品` : `Total ${total} artworks`}
      </span>

      <div className={styles.paginationPager}>
          <a
            href={page > 1 ? `${formAction ?? action}${queryString(worksStateToSearchParams({ ...draft, page: page - 1 }))}` : undefined}
            className={styles.pageButton}
            role="link"
            tabIndex={0}
            aria-disabled={page === 1 ? 'true' : undefined}
            aria-label={zh ? '上一页' : 'Previous page'}
            onClick={(event) => {
              if (page === 1) event.preventDefault()
              else handlePageLinkClick(event, page - 1)
            }}
          >
            <span aria-hidden="true">‹</span>
          </a>

        <div className={styles.pageNumbers}>
          {items.map((item, index) => (
            item === 'ellipsis' ? (
              <span key={`ellipsis-${index}`} className={styles.pageEllipsis} aria-hidden="true">···</span>
            ) : (
              <Link
                key={item}
                href={pageHref(item)}
                className={styles.pageButton}
                aria-current={item === page ? 'page' : undefined}
                aria-label={zh ? `第 ${item} 页` : `Page ${item}`}
                onClick={(event) => handlePageLinkClick(event, item)}
              >
                {item}
              </Link>
            )
          ))}
        </div>

        <span className={styles.pageCompact} aria-hidden="true">
          {page} / {totalPages}
        </span>

          <a
            href={page < totalPages ? `${formAction ?? action}${queryString(worksStateToSearchParams({ ...draft, page: page + 1 }))}` : undefined}
            className={styles.pageButton}
            role="link"
            tabIndex={0}
            aria-disabled={page === totalPages ? 'true' : undefined}
            aria-label={zh ? '下一页' : 'Next page'}
            onClick={(event) => {
              if (page === totalPages) event.preventDefault()
              else handlePageLinkClick(event, page + 1)
            }}
          >
            <span aria-hidden="true">›</span>
          </a>
      </div>

      <label className={styles.perPageWrap}>
        <span className="sr-only">{zh ? '每页显示数量' : 'Artworks per page'}</span>
        <select
          form="works-filter"
          name="perPage"
          aria-label={zh ? '每页显示数量' : 'Artworks per page'}
          className={styles.perPageSelect}
          value={String(perPage)}
          onChange={(event) => handlePerPageChange(event.target.value)}
        >
          {pageSizes.map((size) => (
            <option key={size} value={String(size)}>
              {zh ? `${size} 件/页` : `${size} artworks/page`}
            </option>
          ))}
        </select>
      </label>

      <form action={formAction ?? action} className={styles.pageJump} onSubmit={(event) => {
        event.preventDefault()
        submitJump()
      }}>
        {Object.entries(worksStateToSearchParams(draft)).flatMap(([name, value]) =>
          (Array.isArray(value) ? value : value === undefined ? [] : [value]).map((part) => <input key={`${name}:${part}`} type="hidden" name={name} value={part} />),
        )}
        <label htmlFor="works-go-to-page">{zh ? '跳至第' : 'Go to Page'}</label>
        <input
          id="works-go-to-page"
          name="goToPage"
          type="text"
          inputMode="numeric"
          enterKeyHint="go"
          autoComplete="off"
          value={jumpValue}
          aria-label={zh ? '跳至页码' : 'Go to Page'}
          onChange={(event) => setEdited({ page, value: event.target.value })}
        />
        {zh && <span aria-hidden="true">页</span>}
        <button
          type="submit"
          className={styles.pageJumpGo}
        >
          {zh ? '前往' : 'Go'}
        </button>
      </form>
    </nav>
  )
}

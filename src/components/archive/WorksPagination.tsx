'use client'

import { useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  pageSizes,
  paginationItems,
  queryString,
  resolveGoToPage,
  type PageSize,
  type SearchParams,
} from '../../lib/content/queries'
import styles from './archive.module.css'

export function WorksPagination({
  action,
  zh,
  state,
  total,
  page,
  totalPages,
  perPage,
}: {
  action: string
  zh: boolean
  state: SearchParams
  total: number
  page: number
  totalPages: number
  perPage: PageSize
}) {
  const router = useRouter()
  const [edited, setEdited] = useState<{ page: number; value: string } | null>(null)
  const draft = edited && edited.page === page ? edited.value : String(page)

  function pageHref(targetPage: number): string {
    const query = queryString(state, {
      page: targetPage <= 1 ? undefined : String(targetPage),
      perPage: perPage === 20 ? undefined : String(perPage),
    })
    return `${action}${query}`
  }

  function changePerPage(nextValue: string) {
    const nextSize = nextValue === '40' || nextValue === '60' ? nextValue : undefined
    const query = queryString(state, { perPage: nextSize, page: undefined })
    setEdited(null)
    router.replace(`${action}${query}`, { scroll: false })
  }

  function submitJump() {
    const target = resolveGoToPage(draft, totalPages)
    setEdited(null)
    if (target !== null && target !== page) router.push(pageHref(target))
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      submitJump()
    }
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
        {page > 1 ? (
          <Link
            href={pageHref(page - 1)}
            className={styles.pageButton}
            aria-label={zh ? '上一页' : 'Previous page'}
          >
            <span aria-hidden="true">‹</span>
          </Link>
        ) : (
          <button
            type="button"
            disabled
            className={styles.pageButton}
            aria-label={zh ? '上一页' : 'Previous page'}
          >
            <span aria-hidden="true">‹</span>
          </button>
        )}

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
              >
                {item}
              </Link>
            )
          ))}
        </div>

        <span className={styles.pageCompact} aria-hidden="true">
          {page} / {totalPages}
        </span>

        {page < totalPages ? (
          <Link
            href={pageHref(page + 1)}
            className={styles.pageButton}
            aria-label={zh ? '下一页' : 'Next page'}
          >
            <span aria-hidden="true">›</span>
          </Link>
        ) : (
          <button
            type="button"
            disabled
            className={styles.pageButton}
            aria-label={zh ? '下一页' : 'Next page'}
          >
            <span aria-hidden="true">›</span>
          </button>
        )}
      </div>

      <label className={styles.perPageWrap}>
        <span className="sr-only">{zh ? '每页显示数量' : 'Artworks per page'}</span>
        <select
          form="works-filter"
          name="perPage"
          aria-label={zh ? '每页显示数量' : 'Artworks per page'}
          className={styles.perPageSelect}
          value={String(perPage)}
          onChange={(event) => changePerPage(event.target.value)}
        >
          {pageSizes.map((size) => (
            <option key={size} value={String(size)}>
              {zh ? `${size} 件/页` : `${size} artworks/page`}
            </option>
          ))}
        </select>
      </label>

      <div className={styles.pageJump}>
        <label htmlFor="works-go-to-page">{zh ? '跳至第' : 'Go to Page'}</label>
        <input
          id="works-go-to-page"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={draft}
          aria-label={zh ? '跳至页码' : 'Go to Page'}
          onChange={(event) => setEdited({ page, value: event.target.value })}
          onKeyDown={handleKeyDown}
        />
        {zh && <span aria-hidden="true">页</span>}
      </div>
    </nav>
  )
}

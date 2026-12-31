import Link from 'next/link'
import { assertLocale, type Locale } from '../../../../i18n/locale'
import { SearchControls } from '../../../../components/archive/SearchControls'
import { WorkImage } from '../../../../components/archive/WorkImage'
import styles from '../../../../components/archive/search.module.css'
import { formAction, pageMetadata, siteBasePath, typeLabel } from '../../../../lib/content/metadata'
import {
  entrySearchCategory,
  parseSearchCategories,
  positivePage,
  queryString,
  safeSearchBack,
  searchText,
  validSearchText,
  type SearchCategory,
  type SearchParams,
} from '../../../../lib/content/queries'
import { searchArchive } from '../../../../lib/content/search'
import { entryHref, type ArchiveEntry } from '../../../../lib/content/types'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/search', typeLabel(locale, 'Search', '搜索'))
}

const rowLabels: Record<Locale, Record<SearchCategory, string>> = {
  en: {
    work: 'work:',
    exhibition: 'exhibition:',
    literature: 'literature:',
    publication: 'publication:',
    news: 'NEWS:',
  },
  zh: {
    work: '作品：',
    exhibition: '展览：',
    literature: '文献：',
    publication: '出版物：',
    news: '新闻：',
  },
}

function titleWithYear(entry: ArchiveEntry): string {
  const yearMatch = /^(\d{4})/.exec(entry.date.trim())
  if (!yearMatch) return entry.title
  const year = yearMatch[1]
  if (entry.title.trim().endsWith(year)) return entry.title
  return `${entry.title}, ${year}`
}

function ResultRow({ entry, locale }: { entry: ArchiveEntry; locale: Locale }) {
  const category = entrySearchCategory(entry)
  if (!category) return null
  const label = rowLabels[locale][category]
  const href = entryHref(locale, entry)
  const heading = titleWithYear(entry)
  const image = entry.images[0]
  const isTextOnly = category === 'literature' || category === 'news'

  if (isTextOnly) {
    return (
      <li className={styles.resultItem} data-search-category={category}>
        <Link href={href} prefetch={false} className={styles.resultLink}>
          <div className={styles.textLayout}>
            <span className={styles.categoryTag}>{label}</span>
            <h2 className={styles.resultTitle}>{heading}</h2>
            {entry.summary && <p className={styles.fullExcerpt}>{entry.summary}</p>}
          </div>
        </Link>
      </li>
    )
  }

  return (
    <li className={styles.resultItem} data-search-category={category}>
      <Link href={href} prefetch={false} className={styles.resultLink}>
        <div className={styles.visualLayout}>
          <span className={styles.categoryTag}>{label}</span>
          <h2 className={styles.resultTitle}>{heading}</h2>
          {image && (
            <div className={styles.thumbSlot}>
              <div
                className={category === 'work' ? styles.workThumb : styles.mediaThumb}
                data-search-thumb={category}
              >
                <WorkImage image={image} sizes="145px" />
              </div>
            </div>
          )}
          <div className={styles.resultMeta}>
            {category === 'work' && (
              <>
                {entry.details && entry.details.length > 0 && (
                  <p className={styles.metaLine}>{entry.details.join(' / ')}</p>
                )}
                {entry.dimensions && <p className={styles.metaLine}>{entry.dimensions}</p>}
              </>
            )}
            {category === 'exhibition' && entry.summary && (
              <p className={styles.excerpt}>{entry.summary}</p>
            )}
            {category === 'publication' && (
              <>
                {entry.details && entry.details.length > 0
                  ? entry.details.map((line, index) => (
                      <p key={index} className={styles.metaLine}>{line}</p>
                    ))
                  : entry.summary && <p className={styles.excerpt}>{entry.summary}</p>}
              </>
            )}
          </div>
        </div>
      </Link>
    </li>
  )
}

export default async function SearchPage({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<SearchParams>
}) {
  const locale = assertLocale((await params).locale)
  const zh = locale === 'zh'
  const state = await searchParams
  const query = searchText(state)
  const page = positivePage(state)
  const categories = parseSearchCategories(state)
  const valid = validSearchText(query)
  const results = await searchArchive(locale, query, page, categories)
  const shown = results.docs
  const route = `/${locale}/search`
  const closeHref = safeSearchBack(state.back, locale, siteBasePath())
  const carriedBack = closeHref !== `/${locale}` ? closeHref : undefined
  const paginationBase: SearchParams = {
    q: query,
    in: categories.length ? categories : undefined,
    back: carriedBack,
  }

  return (
    <section className={styles.searchPage} data-archive-page="search">
      <h1 className="sr-only">{zh ? '搜索' : 'Search'}</h1>
      <Link href={closeHref} className={styles.closeButton} aria-label={zh ? '关闭' : 'Close'}>
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M5 5L19 19M19 5L5 19" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </Link>

      <SearchControls
        route={route}
        action={formAction(route)}
        locale={locale}
        query={query}
        selected={categories}
        back={carriedBack}
      />

      {query && !valid && (
        <p className={styles.message}>{zh ? '请输入 2–80 个字符。' : 'Enter between 2 and 80 characters.'}</p>
      )}

      {valid && (
        <>
          <p className={styles.totalResult} data-search-total="">
            {zh ? `搜索结果：${results.totalDocs}` : `Total Result: ${results.totalDocs}`}
          </p>
          {shown.length === 0 ? (
            <div className={styles.emptyDivider}>
              <p className={styles.message}>{zh ? '没有搜索结果。' : 'No results.'}</p>
            </div>
          ) : (
            <ol className={styles.results}>
              {shown.map((entry) => (
                <ResultRow key={`${entry.type}:${entry.slug}`} entry={entry} locale={locale} />
              ))}
            </ol>
          )}
        </>
      )}

      {valid && results.totalPages > 1 && (
        <nav className={styles.pagination} aria-label={zh ? '分页' : 'Pagination'}>
          {results.hasPrevPage && (
            <Link href={route + queryString(paginationBase, { page: String(page - 1) })} prefetch={false}>
              {zh ? '上一页' : 'Previous page'}
            </Link>
          )}
          {results.hasNextPage && (
            <Link href={route + queryString(paginationBase, { page: String(page + 1) })} prefetch={false}>
              {zh ? '下一页' : 'Next page'}
            </Link>
          )}
        </nav>
      )}
    </section>
  )
}

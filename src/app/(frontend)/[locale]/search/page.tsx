import { formAction, pageMetadata, typeLabel } from '../../../../lib/content/metadata'
import Link from 'next/link'
import { ArchiveCard } from '../../../../components/archive/ArchiveCard'
import styles from '../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../i18n/locale'
import { searchArchive } from '../../../../lib/content/search'
import { entryTypes, positivePage, queryString, searchText, validSearchText, type SearchParams } from '../../../../lib/content/queries'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/search', typeLabel(locale, 'Search', '搜索'))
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
  const valid = validSearchText(query)
  const results = await searchArchive(locale, query, page)
  const shown = results.docs
  const route = `/${locale}/search`
  const labels = zh
    ? { biography: '生平', artwork: '作品', exhibition: '展览', article: '文章', publication: '出版物' }
    : { biography: 'Biography', artwork: 'Works', exhibition: 'Exhibitions', article: 'Articles', publication: 'Publications' }
  return <section className={styles.contentSection}>
    <div className={styles.sectionHeader}><h1>{zh ? '搜索' : 'Search'}</h1></div>
    <form action={formAction(route)} role="search" className={styles.search}>
      <label htmlFor="archive-query">{zh ? '搜索档案' : 'Search the archive'}</label>
      <div><input id="archive-query" name="q" type="search" minLength={2} maxLength={80} defaultValue={query} required />
        <button type="submit">{zh ? '搜索' : 'Search'}</button></div>
    </form>
    {query && !valid && <p>{zh ? '请输入 2–80 个字符。' : 'Enter between 2 and 80 characters.'}</p>}
    {valid && !shown.length && <p>{zh ? '没有搜索结果。' : 'No results.'}</p>}
    {entryTypes.map((type) => {
      const group = shown.filter((entry) => entry.type === type)
      return group.length > 0 && <section className={styles.section} key={type}>
        <div className={styles.sectionHeader}><h2>{labels[type]}</h2></div>
        <div className={styles.grid}>{group.map((entry) => <ArchiveCard key={entry.slug} entry={entry} locale={locale} />)}</div>
      </section>
    })}
    {results.totalPages > 1 && <nav className={styles.pagination} aria-label={zh ? '分页' : 'Pagination'}>
      {results.hasPrevPage && <Link href={route + queryString({ q: query, page: String(page - 1) })} prefetch={false}>{zh ? '上一页' : 'Previous page'}</Link>}
      {results.hasNextPage && <Link href={route + queryString({ q: query, page: String(page + 1) })} prefetch={false}>{zh ? '下一页' : 'Next page'}</Link>}
    </nav>}
  </section>
}

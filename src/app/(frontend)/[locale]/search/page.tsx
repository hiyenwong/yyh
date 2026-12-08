import { pageMetadata, typeLabel } from '../../../../lib/content/metadata'
import Link from 'next/link'
import { ArchiveCard } from '../../../../components/archive/ArchiveCard'
import styles from '../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../i18n/locale'
import { getArchive } from '../../../../lib/content/archive'
import { entryTypes, positivePage, queryString, type SearchParams } from '../../../../lib/content/queries'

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
  const query = (typeof state.q === 'string' ? state.q : state.q?.[0] ?? '').trim()
  const page = positivePage(state)
  const valid = [...query].length >= 2 && [...query].length <= 80
  const archive = valid ? await getArchive(locale) : undefined
  const results = archive?.entries.filter((entry) => entry.type !== 'biography' &&
    [entry.title, entry.summary, entry.author].some((text) => text?.toLocaleLowerCase(locale).includes(query.toLocaleLowerCase(locale)))) ?? []
  const shown = page > 0 ? results.slice((page - 1) * 20, page * 20) : []
  const route = `/${locale}/search`
  const labels = zh
    ? { biography: '生平', artwork: '作品', exhibition: '展览', article: '文章', publication: '出版物' }
    : { biography: 'Biography', artwork: 'Works', exhibition: 'Exhibitions', article: 'Articles', publication: 'Publications' }
  return <section className={styles.contentSection}>
    <div className={styles.sectionHeader}><h1>{zh ? '搜索' : 'Search'}</h1></div>
    <form action={route} role="search" className={styles.search}>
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
    {results.length > 20 && <nav className={styles.pagination} aria-label={zh ? '分页' : 'Pagination'}>
      {page > 1 && <Link href={route + queryString({ q: query, page: String(page - 1) })}>{zh ? '上一页' : 'Previous page'}</Link>}
      {page * 20 < results.length && <Link href={route + queryString({ q: query, page: String(page + 1) })}>{zh ? '下一页' : 'Next page'}</Link>}
    </nav>}
  </section>
}

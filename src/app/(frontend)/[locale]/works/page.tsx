import { formAction, pageMetadata, typeLabel } from '../../../../lib/content/metadata'
import { LiveFilters, LiveSort } from '../../../../components/archive/LiveFilters'
import Link from 'next/link'
import { RestoreWorksScroll } from '../../../../components/archive/WorksScroll'
import { ArchiveCard } from '../../../../components/archive/ArchiveCard'
import styles from '../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../i18n/locale'
import { getArchive } from '../../../../lib/content/archive'
import { listWorks, positivePage, queryString, sizes, values, type SearchParams } from '../../../../lib/content/queries'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/works', typeLabel(locale, 'Works', '作品'))
}

export default async function Works({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<SearchParams>
}) {
  const locale = assertLocale((await params).locale)
  const zh = locale === 'zh'
  const state = await searchParams
  const archive = await getArchive(locale)
  const result = listWorks(archive.entries, state, locale)
  const page = positivePage(state)
  const totalPages = Math.max(1, Math.ceil(result.length / 20))
  const shown = page > 0 ? result.slice((page - 1) * 20, page * 20) : []
  const route = `/${locale}/works`
  const filterKey = queryString(state, { page: undefined })
  const sort = values(state, 'sort')[0] ?? 'date-desc'
  const groups = [
    { key: 'genre', label: zh ? '题材' : 'Genre', terms: archive.terms.genre },
    { key: 'medium', label: zh ? '媒介' : 'Medium', terms: archive.terms.medium },
    { key: 'support', label: zh ? '基底' : 'Support', terms: archive.terms.support },
    { key: 'size', label: zh ? '尺寸' : 'Size', terms: sizes.map((slug) => ({
      slug, name: slug === 'unknown' ? (zh ? '未知' : 'Unknown') : slug.toUpperCase(),
    })) },
  ]
  return (
    <section data-archive-page="works" className={styles.catalogue}>
      <RestoreWorksScroll />
      <h1 className="sr-only">{zh ? '作品' : 'Works'}</h1>
      <LiveFilters key={filterKey} action={route} nativeAction={formAction(route)} className={styles.catalogueFilter}>
        <div className={styles.filterHeading}><span>{zh ? '作品筛选' : 'works search by'}</span><Link href={route}>{zh ? '清除筛选' : 'Clear Filter'} ×</Link></div>
        {groups.filter((group) => group.terms.length).map(({ key, label, terms }) => (
          <fieldset key={key}>
            <legend className="sr-only">{label}</legend>
            {terms.map(({ slug, name }) => <label key={slug} className={styles.filterChip}>
              <input type="checkbox" name={key} value={slug} defaultChecked={values(state, key).includes(slug)} />
              <span>{name}</span>
            </label>)}
          </fieldset>
        ))}
        <div className={styles.catalogueYears}>
          <Link href={route + queryString(state, { genre: undefined, medium: undefined, support: undefined, size: undefined, from: undefined, to: undefined, page: undefined })}>{zh ? '全部' : 'All'}</Link>
          {[1970, 1980, 1990, 2000, 2010].map((year) => <Link key={year}
            aria-current={values(state, 'from')[0] === String(year) && values(state, 'to')[0] === String(year + 9) ? 'true' : undefined}
            href={route + queryString(state, { from: String(year), to: String(year + 9), page: undefined })}>
            {zh ? `${year} 年代` : `${String(year).slice(-2)}s`}
          </Link>)}
        </div>
        <div className={styles.filterRow}>
          <label>{zh ? '起始年份' : 'From year'} <input name="from" inputMode="numeric" pattern="[0-9]{4}" defaultValue={values(state, 'from')[0]} /></label>
          <label>{zh ? '结束年份' : 'To year'} <input name="to" inputMode="numeric" pattern="[0-9]{4}" defaultValue={values(state, 'to')[0]} /></label>
          <button type="submit">{zh ? '应用' : 'Apply filters'}</button>
        </div>
      </LiveFilters>
      <LiveSort className={styles.catalogueSort}>
          <label>{zh ? '排序' : 'Sort by'} <select key={sort} form="works-filter" name="sort" defaultValue={sort}>
            <option value="date-desc">{zh ? '日期从新到旧' : 'Newest first'}</option>
            <option value="date-asc">{zh ? '日期从旧到新' : 'Oldest first'}</option>
            <option value="title-asc">{zh ? '标题' : 'Title'}</option>
            <option value="size-desc">{zh ? '尺寸从大到小' : 'Largest first'}</option>
            <option value="size-asc">{zh ? '尺寸从小到大' : 'Smallest first'}</option>
          </select></label>
      </LiveSort>
      <div className={styles.grid}>
        {shown.map((entry) => <ArchiveCard key={entry.slug} entry={entry} locale={locale}
          href={`${route}/${entry.slug}${queryString(state)}`} />)}
      </div>
      {!shown.length && <p>{zh ? '没有符合条件的作品。' : 'No works match these filters.'}</p>}
      <nav aria-label={zh ? '分页' : 'Pagination'} className={styles.pagination}>
        <span>{zh ? `共 ${result.length} 件作品` : `${result.length} works`}</span>
        {(page < 1 || page > totalPages) && <Link href={route + queryString(state, { page: undefined })}>{zh ? '返回第一页' : 'First page'}</Link>}
        {page > 1 && page <= totalPages && <Link href={route + queryString(state, { page: String(page - 1) })}>{zh ? '上一页' : 'Previous page'}</Link>}
        {page >= 1 && page <= totalPages && <span>{page} / {totalPages}</span>}
        {page >= 1 && page < totalPages && <Link href={route + queryString(state, { page: String(page + 1) })}>{zh ? '下一页' : 'Next page'}</Link>}
      </nav>
    </section>
  )
}

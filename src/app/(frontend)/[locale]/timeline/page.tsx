import { pageMetadata, typeLabel } from '../../../../lib/content/metadata'
import Link from 'next/link'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { ArchiveCard } from '../../../../components/archive/ArchiveCard'
import styles from '../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../i18n/locale'
import { getArchive } from '../../../../lib/content/archive'
import { entryTypes, queryString, timelineEntries, timelineTypes, values, type SearchParams } from '../../../../lib/content/queries'
import { entryHref, type ArchiveEntry } from '../../../../lib/content/types'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/timeline', typeLabel(locale, 'Timeline', '年表'))
}

/** The undated label is wider than the four-digit year column, so it is set smaller instead of running into the entries. */
function yearLabelClass(label: string, undated: string): string | undefined {
  return label === undated ? styles.timelineLabelText : undefined
}

export default async function Timeline({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<SearchParams>
}) {
  const locale = assertLocale((await params).locale)
  const zh = locale === 'zh'
  const state = await searchParams
  const archive = await getArchive(locale)
  const types = timelineTypes(state)
  const expanded = values(state, 'expanded')
  const articleKind = values(state, 'articleKind')[0]
  const hideBrief = values(state, 'brief').includes('off')
  const labels = zh
    ? { biography: '生平', artwork: '作品', exhibition: '展览', article: '文献与新闻', publication: '出版物' }
    : { biography: 'biography', artwork: 'works', exhibition: 'exhibition', article: 'literature and news', publication: 'publication' }
  const undated = zh ? '日期未录' : 'Undated'
  const rows = new Map<string, ArchiveEntry[]>()
  for (const entry of timelineEntries(archive.entries, state, locale)) {
    if (entry.type === 'article' && articleKind && entry.category !== articleKind) continue
    const year = entry.date.slice(0, 4) || undated
    const row = rows.get(year) ?? []
    row.push(entry)
    rows.set(year, row)
  }
  const route = `/${locale}/timeline`
  // Lets a detail page close back to this exact filtered view.
  const backQuery = queryString(state, { expanded: undefined }).slice(1)
  return <section data-archive-page="timeline" className={styles.history}>
    <h1 className="sr-only">{zh ? '年表' : 'Timeline'}</h1>
    <div className={styles.historyFilters}>
      <div className={styles.filterHeading}><span>{zh ? '年代筛选' : 'search by'}</span><Link href={route}><span>{zh ? '清除筛选' : 'Clear Filter'}</span><span aria-hidden="true">×</span></Link></div>
      <div className={styles.decades}>
        {[[undefined, 1969], [1970, 1979], [1980, 1989], [1990, 1999], [2000, 2009], [2010, 2019], [2020, undefined]].map(([from, to]) => {
          const active = values(state, 'from')[0] === from?.toString() && values(state, 'to')[0] === to?.toString()
          return <Link key={from ?? 0} aria-current={active ? 'true' : undefined} href={route + queryString(state, {
            from: from?.toString(), to: to?.toString(), expanded: undefined,
          })}>{from === undefined ? (zh ? '1970 年前' : 'Before 1970') : to === undefined ? (zh ? '2020 年至今' : '2020 - Recent') : zh ? `${from} 年代` : `${from}s`}</Link>
        })}
      </div>
    </div>
    <aside className={styles.historySidebar}>
      <Link className={styles.historyToggle} aria-current={hideBrief ? undefined : 'true'} href={route + queryString(state, { brief: hideBrief ? undefined : 'off' })}>{zh ? '简介' : 'brief'}<span /></Link>
      {(['biography', 'exhibition', 'article', 'publication', 'news', 'artwork'] as const).map((item) => {
        const type = item === 'news' ? 'article' : item
        const active = types.includes(type) && (item === 'news' ? articleKind === 'news' : type !== 'article' || articleKind !== 'news')
        const chosen = active ? [...types].filter((value) => value !== type) : [...new Set([...types, type])]
        return <Link className={styles.historyToggle} key={item} aria-current={active ? 'true' : undefined}
          href={route + queryString(state, {
            types: chosen.length ? chosen.join(',') : 'none',
            articleKind: type !== 'article' ? articleKind : active ? undefined : item === 'news' ? 'news' : 'literature',
            expanded: undefined,
          })}>{item === 'news' ? (zh ? '新闻' : 'NEWS') : item === 'article' ? (zh ? '文献' : 'literature') : labels[type]}<span /></Link>
      })}
    </aside>
    <div className={styles.historyRows}>
      {!hideBrief && archive.intro && <section className={styles.timelineRow}><h2 className={yearLabelClass(archive.briefYear ?? undated, undated)}>{archive.briefYear ?? undated}</h2><p className={styles.timelineIntro}>{archive.intro}</p></section>}
    {rows.size === 0 && <p>{zh ? '没有符合条件的记录。' : 'No entries match these filters.'}</p>}
    {[...rows].sort(([first], [second]) => first.localeCompare(second, 'en', { numeric: true })).map(([year, entries]) => <section className={styles.timelineRow} key={year}>
      <h2 className={yearLabelClass(year, undated)}>{year}</h2>
      <div>
        {entryTypes.map((type) => {
          const group = entries.filter((item) => item.type === type)
          if (!group.length) return null
          const key = `${year}:${type}`
          const open = expanded.includes(key)
          const limit = type === 'article' ? 2 : 3
          return <section key={type} className={styles.timelineGroup} data-timeline-type={type}>
            <h3 className="sr-only">{labels[type]}</h3>
            {type === 'biography' ? group.slice(0, open ? undefined : limit).map((entry) => (
              // 总监定案（HIY-65）：年表上的生平条目只显示年份和正文。
              <article id={entry.slug} key={entry.slug} data-timeline-entry="biography">
                {entry.body && <RichText data={entry.body} />}
              </article>
            )) : <div className={styles.grid}>
              {group.slice(0, open ? undefined : limit).map((entry) => <ArchiveCard key={entry.slug} entry={entry} locale={locale}
                href={backQuery ? `${entryHref(locale, entry)}?back=${encodeURIComponent(backQuery)}` : undefined} />)}
            </div>}
            {group.length > limit && <Link className={styles.yearMore} href={route + queryString(state, {
              expanded: open ? expanded.filter((item) => item !== key) : [...expanded, key],
            })} scroll={false}>{open ? (zh ? '收起' : 'Collapse') : (zh ? '更多' : 'More')}</Link>}
          </section>
        })}
      </div>
    </section>)}
    </div>
  </section>
}

import { pageMetadata, typeLabel } from '../../../../lib/content/metadata'
import Link from 'next/link'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { ArchiveCard } from '../../../../components/archive/ArchiveCard'
import styles from '../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../i18n/locale'
import { getArchive } from '../../../../lib/content/archive'
import { entryTypes, queryString, values, yearMatches, type SearchParams } from '../../../../lib/content/queries'
import type { ArchiveEntry } from '../../../../lib/content/types'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/timeline', typeLabel(locale, 'Timeline', '年表'))
}

export default async function Timeline({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<SearchParams>
}) {
  const locale = assertLocale((await params).locale)
  const zh = locale === 'zh'
  const state = await searchParams
  const archive = await getArchive(locale)
  const chosen = values(state, 'types')
  const types = chosen.length ? entryTypes.filter((type) => chosen.includes(type)) : ['biography']
  const expanded = values(state, 'expanded')
  const labels = zh
    ? { biography: '生平', artwork: '作品', exhibition: '展览', article: '文献与新闻', publication: '出版物' }
    : { biography: 'Biography', artwork: 'Works', exhibition: 'Exhibitions', article: 'Literature and news', publication: 'Publications' }
  const rows = new Map<string, ArchiveEntry[]>()
  for (const entry of archive.entries.filter((entry) => types.includes(entry.type) && yearMatches(entry.date, state))
    .sort((left, right) => right.date.localeCompare(left.date))) {
    const year = entry.date.slice(0, 4) || (zh ? '日期未录' : 'Undated')
    const row = rows.get(year) ?? []
    row.push(entry)
    rows.set(year, row)
  }
  const route = `/${locale}/timeline`
  return <section className={styles.contentSection}>
    <div className={styles.sectionHeader}><h1>{zh ? '年表' : 'Timeline'}</h1></div>
    {archive.intro && <p className={styles.timelineIntro}>{archive.intro}</p>}
    <form action={route} className={styles.filters}>
      <fieldset>
        <legend>{zh ? '内容类型' : 'Content type'}</legend>
        {entryTypes.map((type) => <label className={styles.filterChip} key={type}>
          <input type="checkbox" name="types" value={type} defaultChecked={types.includes(type)} />
          <span>{labels[type]}</span>
        </label>)}
      </fieldset>
      <div className={styles.filterRow}>
        <label>{zh ? '起始年份' : 'From year'} <input name="from" pattern="[0-9]{4}" inputMode="numeric" defaultValue={values(state, 'from')[0]} /></label>
        <label>{zh ? '结束年份' : 'To year'} <input name="to" pattern="[0-9]{4}" inputMode="numeric" defaultValue={values(state, 'to')[0]} /></label>
        <button type="submit">{zh ? '应用' : 'Apply filters'}</button>
      </div>
    </form>
    {rows.size === 0 && <p>{zh ? '没有符合条件的记录。' : 'No entries match these filters.'}</p>}
    {[...rows].map(([year, entries]) => <section className={styles.timelineRow} key={year}>
      <h2>{year}</h2>
      <div>
        {entryTypes.map((type) => {
          const group = entries.filter((item) => item.type === type)
          if (!group.length) return null
          const key = `${year}:${type}`
          const open = expanded.includes(key)
          return <section key={type} className={styles.timelineGroup}>
            <h3>{labels[type]}</h3>
            {type === 'biography' ? group.slice(0, open ? undefined : 3).map((entry) => (
              <article id={entry.slug} key={entry.slug}><h4>{entry.title}</h4>
                {entry.summary && <p>{entry.summary}</p>}
                {entry.body && <RichText data={entry.body} />}
              </article>
            )) : <div className={styles.grid}>
              {group.slice(0, open ? undefined : 3).map((entry) => <ArchiveCard key={entry.slug} entry={entry} locale={locale} />)}
            </div>}
            {group.length > 3 && <Link href={route + queryString(state, {
              expanded: open ? expanded.filter((item) => item !== key) : [...expanded, key],
            })} scroll={false}>{open ? (zh ? '收起' : 'Collapse') : (zh ? '展开' : 'More')}</Link>}
          </section>
        })}
      </div>
    </section>)}
  </section>
}

import { notFoundMetadata, pageMetadata } from '../../../../../lib/content/metadata'
import { EntryJsonLd } from '../../../../../components/archive/EntryJsonLd'
import { RichText } from '@payloadcms/richtext-lexical/react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArchiveCard } from '../../../../../components/archive/ArchiveCard'
import { MediaRail } from '../../../../../components/archive/MediaRail'
import { ExpandableText } from '../../../../../components/archive/ExpandableText'
import styles from '../../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../../i18n/locale'
import { entryLanguages, getArchive } from '../../../../../lib/content/archive'
import { articleByline } from '../../../../../lib/content/dates'
import { timelineReturnQuery } from '../../../../../lib/content/queries'
import { entryRoutes } from '../../../../../lib/content/types'

export async function generateMetadata({ params }: { params: Promise<{ locale: string; section: string; slug: string }> }) {
  const { locale: rawLocale, section, slug } = await params
  const locale = assertLocale(rawLocale)
  if (section !== 'exhibitions' && section !== 'articles' && section !== 'publications') return notFoundMetadata(locale)
  const archive = await getArchive(locale)
  const entry = archive.entries.find((item) => entryRoutes[item.type] === section && item.slug === slug)
  if (!entry) return notFoundMetadata(locale)
  return pageMetadata(locale, `/${section}/${slug}`, entry.title, entry.summary, entry, await entryLanguages(entry))
}

export default async function EditorialDetail({ params, searchParams }: {
  params: Promise<{ locale: string; section: string; slug: string }>
  searchParams: Promise<{ back?: string | string[] }>
}) {
  const { locale: rawLocale, section, slug } = await params
  const { back } = await searchParams
  const locale = assertLocale(rawLocale)
  if (section !== 'exhibitions' && section !== 'articles' && section !== 'publications') notFound()
  const archive = await getArchive(locale)
  const entry = archive.entries.find((item) => entryRoutes[item.type] === section && item.slug === slug)
  if (!entry) notFound()
  const zh = locale === 'zh'
  const works = new Map(archive.entries.filter((item) => item.type === 'artwork').map((item) => [item.slug, item]))
  const related = (entry.related ?? []).flatMap((slug) => {
    const work = works.get(slug)
    return work ? [work] : []
  })
  const [lead, ...gallery] = entry.images
  const fallbackMetadata = entry.type === 'article'
    ? [
        ...(articleByline(entry.author, entry.date, locale) ? [articleByline(entry.author, entry.date, locale)!] : []),
        ...(entry.details ?? []).map((value, index) => ({ label: index === 0 ? (zh ? '来源' : 'Source') : '', value })),
      ]
    : [
        { label: zh ? '作者' : 'Author', value: entry.author },
        { label: zh ? '日期' : 'Dates', value: entry.date },
        ...(entry.details ?? []).map((value, index) => ({ label: entry.type === 'exhibition' ? (zh ? '场馆' : 'Venue') : index === 0 ? (zh ? '出版信息' : 'Publication') : '', value })),
      ]
  const heading = <div>
    <h1>{entry.title}</h1>
    <div className={styles.detailByline}>{(entry.metadata ?? fallbackMetadata).filter(({ value }) => value).map(({ label, value }, index) => <div key={index}>{label && `${label}: `}{value}</div>)}</div>
  </div>
  return (
    <article className={styles.detailSheet} data-archive-page="detail" data-entry-type={entry.type}>
      <EntryJsonLd entry={entry} />
      <Link className={styles.detailClose} aria-label={zh ? '关闭，返回年表' : 'Close and return to timeline'}
        href={`/${locale}/timeline${timelineReturnQuery(back, { types: entry.type, articleKind: entry.type === 'article' && entry.category === 'news' ? 'news' : undefined })}`}>×</Link>
      <div className={lead && entry.type !== 'article' ? styles.detailLead : undefined}>
        {heading}
        {lead && entry.type !== 'article' && <MediaRail images={[lead]} zh={zh} leadOnly />}
      </div>
      {(entry.summary || entry.body) && <div className={styles.detailText}>
        {entry.type === 'exhibition' ? <ExpandableText zh={zh}>
          {entry.body ? <RichText data={entry.body} /> : <p>{entry.summary}</p>}
        </ExpandableText> : <>
          {entry.summary && !entry.body && <p>{entry.summary}</p>}
          {entry.body && <RichText data={entry.body} />}
        </>}
      </div>}
      {entry.type === 'publication' && entry.contents && !gallery.some((item) => item.section === (zh ? '目录' : 'Contents')) && <section className={styles.detailSection}>
        <h2>{zh ? '目录' : 'Contents'}</h2><p className={styles.preline}>{entry.contents}</p>
      </section>}
      {entry.type === 'exhibition' && gallery.length > 0 && <section className={styles.detailSection}>
        <h2>{zh ? '展览现场' : 'Exhibition View'}</h2>
        <MediaRail images={gallery} zh={zh} autoplay />
      </section>}
      {entry.type !== 'exhibition' && [...new Set(gallery.map((item) => item.section))].map((section) => (
        <section className={styles.detailSection} key={section ?? 'gallery'}>
          <h2>{section ?? (entry.type === 'exhibition' ? (zh ? '展览现场' : 'Exhibition View') : (zh ? '内页' : 'Inside pages'))}</h2>
          <MediaRail images={gallery.filter((item) => item.section === section)} zh={zh} gallery />
          {entry.type === 'publication' && entry.contents && section === (zh ? '目录' : 'Contents')
            && <p className={styles.preline}>{entry.contents}</p>}
        </section>
      ))}
      {related.length > 0 && <section className={styles.detailSection}>
        <h2>{zh ? '相关作品' : 'Works Exhibited'}</h2>
        <div className={styles.grid}>
          {related.map((item) => <ArchiveCard key={item.slug} entry={item} locale={locale} />)}
        </div>
      </section>}
    </article>
  )
}

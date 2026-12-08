import { pageMetadata } from '../../../../../lib/content/metadata'
import { EntryJsonLd } from '../../../../../components/archive/EntryJsonLd'
import { RichText } from '@payloadcms/richtext-lexical/react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArchiveCard } from '../../../../../components/archive/ArchiveCard'
import { MediaRail } from '../../../../../components/archive/MediaRail'
import styles from '../../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../../i18n/locale'
import { getArchive } from '../../../../../lib/content/archive'
import { entryRoutes } from '../../../../../lib/content/types'

export async function generateMetadata({ params }: { params: Promise<{ locale: string; section: string; slug: string }> }) {
  const { locale: rawLocale, section, slug } = await params
  const locale = assertLocale(rawLocale)
  if (section !== 'exhibitions' && section !== 'articles' && section !== 'publications') return {}
  const archive = await getArchive(locale)
  const entry = archive.entries.find((item) => entryRoutes[item.type] === section && item.slug === slug)
  if (!entry) return {}
  return pageMetadata(locale, `/${section}/${slug}`, entry.title, entry.summary, entry)
}

export default async function EditorialDetail({ params }: {
  params: Promise<{ locale: string; section: string; slug: string }>
}) {
  const { locale: rawLocale, section, slug } = await params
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
  return (
    <article className={styles.contentSection}>
      <EntryJsonLd entry={entry} />
      <Link href={`/${locale}/timeline?types=${entry.type}`}>{zh ? '返回年表' : 'Back to timeline'}</Link>
      <div className={styles.editorial}>
        <div className={styles.reading}>
          <h1>{entry.title}</h1>
          <p className={styles.byline}>{[entry.author, entry.date, ...(entry.details ?? [])].filter(Boolean).join(' · ')}</p>
          {entry.summary && <p>{entry.summary}</p>}
          {entry.body && <RichText data={entry.body} />}
          {entry.contents && <><h2>{zh ? '目录' : 'Contents'}</h2><p className={styles.preline}>{entry.contents}</p></>}
        </div>
        <MediaRail images={entry.images} zh={zh} />
      </div>
      {related.length > 0 && <section className={styles.section}>
        <div className={styles.sectionHeader}><h2>{zh ? '相关作品' : 'Related works'}</h2></div>
        <div className={styles.grid}>
          {related.map((item) => <ArchiveCard key={item.slug} entry={item} locale={locale} />)}
        </div>
      </section>}
    </article>
  )
}

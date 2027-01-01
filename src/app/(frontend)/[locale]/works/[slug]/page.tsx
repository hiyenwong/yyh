import { RichText } from '@payloadcms/richtext-lexical/react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { EntryJsonLd } from '../../../../../components/archive/EntryJsonLd'
import { ViewerNav } from '../../../../../components/archive/ViewerNav'
import { ZoomImage } from '../../../../../components/archive/ZoomImage'
import styles from '../../../../../components/archive/archive.module.css'
import { assertLocale } from '../../../../../i18n/locale'
import { entryLanguages, getArchive } from '../../../../../lib/content/archive'
import { notFoundMetadata, pageMetadata } from '../../../../../lib/content/metadata'
import { listWorks, queryString, type SearchParams } from '../../../../../lib/content/queries'
import { relatedLinksForWork } from '../../../../../lib/content/work-relations'

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: rawLocale, slug } = await params
  const locale = assertLocale(rawLocale)
  const archive = await getArchive(locale)
  const entry = archive.entries.find((item) => item.type === 'artwork' && item.slug === slug)
  if (!entry) return notFoundMetadata(locale)
  return pageMetadata(locale, `/works/${slug}`, entry.title, entry.summary, entry, await entryLanguages(entry))
}

export default async function Viewer({ params, searchParams }: {
  params: Promise<{ locale: string; slug: string }>
  searchParams: Promise<SearchParams>
}) {
  const { locale: rawLocale, slug } = await params
  const locale = assertLocale(rawLocale)
  const state = await searchParams
  const archive = await getArchive(locale)
  const work = archive.entries.find((entry) => entry.type === 'artwork' && entry.slug === slug)
  if (!work) notFound()
  const zh = locale === 'zh'
  const matching = listWorks(archive.entries, state, locale)
  const hasContext = matching.some((entry) => entry.slug === slug)
  const sequence = hasContext ? matching : listWorks(archive.entries, {}, locale)
  const index = sequence.findIndex((entry) => entry.slug === slug)
  const query = hasContext ? queryString(state) : ''
  const root = `/${locale}/works`
  const destination = (offset: number) => sequence[index + offset] && `${root}/${sequence[index + offset].slug}${query}`
  const mediumLine = work.details?.map((item) => item.trim()).filter(Boolean).join(' / ') ?? ''
  const dimensionsLine = work.dimensions?.trim() ?? ''
  const dateLine = work.date.trim()
  const summaryLine = work.summary?.trim() ?? ''
  const { exhibitions: relatedExhibitions, publications: relatedPublications } = relatedLinksForWork(work, locale)
  const hasRelated = relatedExhibitions.length > 0 || relatedPublications.length > 0
  return (
    <article className={styles.viewer} data-archive-page="viewer">
      <EntryJsonLd entry={work} />
      <ViewerNav previous={destination(-1)} next={destination(1)} close={root + query} zh={zh} />
      <div className={styles.viewerImage}>
        {work.images[0] && <ZoomImage key={work.slug} image={work.images[0]} zh={zh} />}
      </div>
      <div className={styles.viewerFacts}>
        <div className={styles.viewerCaption} data-work-caption-block>
          <h1 data-work-caption="title">{work.title}</h1>
          {mediumLine && <p data-work-caption="medium">{mediumLine}</p>}
          {dimensionsLine && <p data-work-caption="dimensions">{dimensionsLine}</p>}
          {dateLine && <p data-work-caption="date">{dateLine}</p>}
          {work.body ? (
            <div className={styles.viewerBody} data-work-caption="body">
              <RichText data={work.body} />
            </div>
          ) : summaryLine ? (
            <p className={styles.viewerSummary} data-work-caption="summary">{summaryLine}</p>
          ) : null}
        </div>
        {hasRelated && (
          <div className={styles.viewerRelatedGroup}>
            {relatedExhibitions.length > 0 && (
              <section
                className={styles.viewerRelatedSection}
                aria-labelledby="work-related-exhibitions-heading"
                data-work-related="exhibitions"
              >
                <h2 id="work-related-exhibitions-heading" className={styles.viewerRelatedHeading}>
                  {zh ? '相关展览' : 'Related Exhibitions'}
                </h2>
                <ul className={styles.viewerRelatedList}>
                  {relatedExhibitions.map((item) => (
                    <li key={item.slug}>
                      <Link href={item.href} className={styles.viewerRelatedLink}>{item.label}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {relatedPublications.length > 0 && (
              <section
                className={styles.viewerRelatedSection}
                aria-labelledby="work-related-publications-heading"
                data-work-related="publications"
              >
                <h2 id="work-related-publications-heading" className={styles.viewerRelatedHeading}>
                  {zh ? '相关出版物' : 'Related Publications'}
                </h2>
                <ul className={styles.viewerRelatedList}>
                  {relatedPublications.map((item) => (
                    <li key={item.slug}>
                      <Link href={item.href} className={styles.viewerRelatedLink}>{item.label}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </article>
  )
}

import { notFoundMetadata, pageMetadata } from '../../../../../lib/content/metadata'
import { EntryJsonLd } from '../../../../../components/archive/EntryJsonLd'
import { notFound } from 'next/navigation'
import { assertLocale } from '../../../../../i18n/locale'
import { entryLanguages, getArchive } from '../../../../../lib/content/archive'
import { listWorks, queryString, type SearchParams } from '../../../../../lib/content/queries'
import { ZoomImage } from '../../../../../components/archive/ZoomImage'
import { ViewerNav } from '../../../../../components/archive/ViewerNav'
import styles from '../../../../../components/archive/archive.module.css'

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
  const matching = listWorks(archive.entries, state, locale)
  const hasContext = matching.some((entry) => entry.slug === slug)
  const sequence = hasContext ? matching : listWorks(archive.entries, {}, locale)
  const index = sequence.findIndex((entry) => entry.slug === slug)
  const query = hasContext ? queryString(state) : ''
  const root = `/${locale}/works`
  const destination = (offset: number) => sequence[index + offset] && `${root}/${sequence[index + offset].slug}${query}`
  return (
    <article className={styles.viewer} data-archive-page="viewer">
      <EntryJsonLd entry={work} />
      <ViewerNav previous={destination(-1)} next={destination(1)} close={root + query} zh={locale === 'zh'} />
      <div className={styles.viewerImage}>
        {work.images[0] && <ZoomImage key={work.slug} image={work.images[0]} zh={locale === 'zh'} />}
      </div>
      <div className={styles.viewerFacts}>
      <h1>{work.title}</h1>
      {work.date && <p>{work.date}</p>}
      {work.details?.length ? <p>{work.details.join(' / ')}</p> : null}
      {work.dimensions && <p>{work.dimensions}</p>}
      {work.summary && <p>{work.summary}</p>}
      </div>
    </article>
  )
}

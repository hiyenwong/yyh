import { notFound } from 'next/navigation'
import { assertLocale } from '../../../../../i18n/locale'
import { getArchive } from '../../../../../lib/content/archive'
import { listWorks, queryString, type SearchParams } from '../../../../../lib/content/queries'
import { WorkImage } from '../../../../../components/archive/ArchiveCard'
import { ViewerNav } from '../../../../../components/archive/ViewerNav'
import styles from '../../../../../components/archive/archive.module.css'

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
    <article className={styles.viewer}>
      <ViewerNav previous={destination(-1)} next={destination(1)} close={root + query} zh={locale === 'zh'} />
      <div className={styles.viewerImage}>
        {work.images[0] && <WorkImage image={work.images[0]} priority sizes="(max-width: 760px) 95vw, 75vw" />}
      </div>
      <h1>{work.title}</h1>
      {work.date && <p>{work.date}</p>}
      {work.details?.length ? <p>{work.details.join(' / ')}</p> : null}
      {work.dimensions && <p>{work.dimensions}</p>}
      {work.summary && <p>{work.summary}</p>}
    </article>
  )
}

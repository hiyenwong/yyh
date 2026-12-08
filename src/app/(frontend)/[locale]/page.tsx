import { pageMetadata, typeLabel } from '../../../lib/content/metadata'
import Link from 'next/link'
import { assertLocale } from '../../../i18n/locale'
import { getArchive } from '../../../lib/content/archive'
import { entryHref } from '../../../lib/content/types'
import { ArchiveCard, WorkImage } from '../../../components/archive/ArchiveCard'
import styles from '../../../components/archive/archive.module.css'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '', typeLabel(locale, 'Yu Youhan', '余友涵'))
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  const zh = locale === 'zh'
  const archive = await getArchive(locale)
  const works = archive.entries.filter((entry) => entry.type === 'artwork')
  const featured = works.find(({ slug }) => slug === archive.featured) ?? works[0]
  const exhibitions = archive.entries.filter((entry) => entry.type === 'exhibition')
  const selectedExhibitions = exhibitions.filter(({ slug }) => archive.featuredExhibitions?.includes(slug))
  const quotes = archive.entries.filter((entry) => entry.type === 'article' && archive.featuredQuotes?.includes(entry.slug))
  return (
    <>
      <section data-archive-page="home" className={styles.hero} aria-label={zh ? '艺术家与代表作品' : 'Artist and featured work'}>
        {featured?.images[0] && (
          <Link href={entryHref(locale, featured)} className={styles.heroArt}>
            <WorkImage image={featured.images[0]} priority sizes="(max-width: 760px) 61vw, 42vw" />
            <span>{featured.title}{featured.date && <><br />{featured.date}</>}</span>
          </Link>
        )}
        <div className={styles.intro}>
          <h1>{zh ? '余友涵' : 'Yu Youhan'} <small>(1943–2023)</small></h1>
          {(archive.bioText ?? archive.intro) && <p>{archive.bioText ?? archive.intro}</p>}
          <Link href={`/${locale}/about`}>{zh ? '更多' : 'More'}</Link>
        </div>
        {archive.quote && <blockquote className={styles.heroQuote}>{archive.quote}</blockquote>}
        {(quotes[0]?.summary ?? archive.intro) && <p className={styles.heroExcerpt}>{quotes[0]?.summary ?? archive.intro}</p>}
        {archive.quote && <blockquote className={styles.heroReprise}>{archive.quote}</blockquote>}
      </section>
      <section className={styles.section} aria-label={zh ? '作品' : 'Works'}>
        {archive.terms.genre.length > 0 ? (
          archive.terms.genre.map((genre, index) => (
            <div className={`${styles.grid} ${styles.genreBand}`} data-band={index % 3} key={genre.slug}>
              <Link className={styles.labelTile} href={`/${locale}/works?genre=${genre.slug}`}>
                <strong>{genre.name}</strong><span>{zh ? '绘画' : 'painting'}</span>
              </Link>
              {works.filter((entry) => entry.genre?.includes(genre.slug)).slice(0, index === 0 ? 3 : 6).map((entry) =>
                <ArchiveCard key={entry.slug} entry={entry} locale={locale} />)}
            </div>
          ))
        ) : <Link href={`/${locale}/works`}>{zh ? '浏览作品' : 'Browse works'}</Link>}
      </section>
      {(selectedExhibitions.length > 0 || exhibitions.length > 0) && (
        <section className={styles.section}>
          <div className={`${styles.grid} ${styles.homeExhibitions}`}>
            <Link className={styles.labelTile} href={`/${locale}/timeline?types=exhibition`}><strong>{zh ? '展览' : 'exhibition'}</strong></Link>
            {(selectedExhibitions.length ? selectedExhibitions : exhibitions).slice(0, 7).map((entry) =>
              <ArchiveCard key={entry.slug} entry={entry} locale={locale} />)}
          </div>
        </section>
      )}
      {quotes.length > 0 && <section className={styles.section}><div className={`${styles.grid} ${styles.homeLiterature}`}>
        <Link className={styles.labelTile} href={`/${locale}/timeline?types=article`}><strong>{zh ? '文献' : 'literature'}</strong></Link>
        {quotes.map((entry) => <ArchiveCard key={entry.slug} entry={entry} locale={locale} />)}
      </div></section>}
      {archive.studioLogo && <div className={styles.homeStudio} aria-label={zh ? '工作室' : 'Studio'}>
        <Link href={`/${locale}/about`}><WorkImage image={archive.studioLogo} sizes="14vw" /></Link>
        <Link href={`/${locale}/about`}>{zh ? '工作室' : 'Studio'}</Link>
      </div>}
    </>
  )
}

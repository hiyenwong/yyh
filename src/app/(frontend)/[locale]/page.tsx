import Link from 'next/link'
import { WorkImage } from '../../../components/archive/WorkImage'
import { assertLocale, type Locale } from '../../../i18n/locale'
import { getArchive } from '../../../lib/content/archive'
import { pageMetadata, typeLabel } from '../../../lib/content/metadata'
import { entryHref, type ArchiveEntry, type ArchiveImage } from '../../../lib/content/types'
import styles from './home.module.css'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '', typeLabel(locale, 'Yu Youhan', '余友涵'))
}

const workSlots = {
  figure: ['figureOne', 'figureTwo', 'figureThree', 'figureFour'],
  abstract: ['abstractOne', 'abstractTwo', 'abstractThree', 'abstractFour', 'abstractFive'],
  landscape: ['landscapeOne', 'landscapeTwo', 'landscapeThree', 'landscapeFour', 'landscapeFive'],
}

const exhibitionSlots = [
  { area: 'exhibitionOne', wide: true }, { area: 'exhibitionTwo', wide: true },
  { area: 'exhibitionThree' }, { area: 'exhibitionFour' }, { area: 'exhibitionFive' },
  { area: 'exhibitionSix' }, { area: 'exhibitionSeven', wide: true },
  { area: 'exhibitionEight' }, { area: 'exhibitionNine' },
]

const literatureSlots = [
  { area: 'literatureOne', long: true, tone: 'dark' }, { area: 'literatureTwo' }, { area: 'literatureThree' },
  { area: 'literatureFour' }, { area: 'literatureFive', tone: 'gray' }, { area: 'literatureSix', long: true },
  { area: 'literatureSeven' }, { area: 'literatureEight' }, { area: 'literatureNine', tone: 'gray' },
  { area: 'literatureTen', long: true }, { area: 'literatureEleven', tone: 'dark' },
]

function selection(entries: ArchiveEntry[], slugs: string[] = []) {
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]))
  return slugs.flatMap((slug) => bySlug.get(slug) ?? [])
}

function Caption({ entry }: { entry: ArchiveEntry }) {
  return <div className={styles.caption}>
    <strong>{entry.title}</strong>
    {[...(entry.details ?? []), entry.dimensions, entry.date].filter(Boolean).map((line, index) =>
      <span key={index}>{line}</span>)}
  </div>
}

function WorkTile({ entry, locale, area }: { entry: ArchiveEntry; locale: Locale; area?: string }) {
  return <Link href={entryHref(locale, entry)} className={styles.workTile} prefetch={false} style={{ gridArea: area }}>
    {entry.images[0] && <div className={styles.workArt}><WorkImage image={entry.images[0]} /></div>}
    <Caption entry={entry} />
  </Link>
}

function Excerpt({ entry, locale, area, tone, repeat }: { entry: ArchiveEntry; locale: Locale; area: string; tone?: string; repeat?: boolean }) {
  return <blockquote className={styles.excerpt} style={{ gridArea: area }} data-tone={tone} data-repeat={repeat}>
    <Link href={entryHref(locale, entry)} prefetch={false}>
      <span>{entry.summary ?? entry.title}</span>
      {entry.author && <cite>{entry.author}</cite>}
    </Link>
  </blockquote>
}

function ExhibitionTile({ entry, image, locale, area, wide, gray, repeat }: {
  entry: ArchiveEntry; image?: ArchiveImage; locale: Locale; area: string; wide?: boolean; gray?: boolean; repeat?: boolean
}) {
  return <Link href={entryHref(locale, entry)} className={styles.exhibitionTile} prefetch={false}
    style={{ gridArea: area }} data-wide={wide} data-tone={gray ? 'gray' : undefined} data-repeat={repeat}>
    {image && <div className={styles.exhibitionArt}><WorkImage image={image} sizes={wide ? '(max-width: 760px) 48vw, 22vw' : undefined} /></div>}
    <Caption entry={{ ...entry, details: entry.location, date: entry.date.slice(0, 4) }} />
  </Link>
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  const zh = locale === 'zh'
  const archive = await getArchive(locale)
  const works = archive.entries.filter((entry) => entry.type === 'artwork')
  const featured = works.find(({ slug }) => slug === archive.featured) ?? works[0]
  const intro = archive.homeIntro ?? archive.intro
  const featuredWorks = selection(works, archive.featuredWorks)
  const orderedWorks = featuredWorks.length ? featuredWorks : works
  const exhibitions = archive.entries.filter((entry) => entry.type === 'exhibition')
  const featuredExhibitions = selection(exhibitions, archive.featuredExhibitions)
  const shownExhibitions = featuredExhibitions.length ? featuredExhibitions : exhibitions
  const quotes = selection(archive.entries.filter((entry) => entry.type === 'article'), archive.featuredQuotes)
  const [firstQuote, secondQuote] = quotes
  const [leadExhibition] = shownExhibitions
  const galleryLayout = shownExhibitions.length === 1 && leadExhibition.images.length >= 3

  return <div data-archive-page="home" className={styles.home}>
    <section aria-label={zh ? '艺术家与代表作品' : 'Artist and featured work'} className={styles.hero}>
      {featured?.images[0] && <Link href={entryHref(locale, featured)} className={styles.heroArt}>
        <WorkImage image={featured.images[0]} priority sizes="(max-width: 760px) 61vw, 23vw" />
        <Caption entry={featured} />
      </Link>}
      <div className={styles.intro}>
        <h1>{zh ? '余友涵' : 'Yu Youhan'} <small>(1943–2023)</small></h1>
        {intro && <p>{intro}</p>}
        <Link href={`/${locale}/about`}>{zh ? '更多' : 'More'}</Link>
      </div>
      {archive.quote && <blockquote className={styles.heroQuote}>{archive.quote}</blockquote>}
      {intro && <Link href={`/${locale}/about`} className={styles.heroExcerpt}><span>{intro}</span></Link>}
      {archive.quote && <blockquote className={styles.heroReprise}>{archive.quote}</blockquote>}
    </section>

    <section aria-label={zh ? '作品' : 'Works'} data-home-section="works" className={styles.mosaic}>
      {Object.entries(workSlots).map(([genre, slots]) => {
        const term = archive.terms.genre.find(({ slug }) => slug === genre)
        const group = orderedWorks.filter((entry) => entry.genre?.includes(genre)).slice(0, slots.length)
        if (!term || !group.length) return null
        return <div key={genre} className={styles.group}>
          <Link className={styles.label} href={`/${locale}/works?genre=${genre}`} style={{ gridArea: genre }}>
            {term.name}<span>{zh ? '绘画' : 'painting'}</span>
          </Link>
          {group.map((entry, index) => <WorkTile key={entry.slug} entry={entry} locale={locale} area={slots[index]} />)}
          {genre === 'figure' && archive.featuredPortrait && <Link className={styles.workTile} href={`/${locale}/about`} style={{ gridArea: 'portrait' }}>
            <div className={styles.workArt}><WorkImage image={archive.featuredPortrait} /></div>
            <span className={styles.caption}>{archive.featuredPortrait.alt}</span>
          </Link>}
        </div>
      })}
      {orderedWorks.some((entry) => !entry.genre?.some((genre) => Object.hasOwn(workSlots, genre))) &&
        orderedWorks.filter((entry) => !entry.genre?.some((genre) => Object.hasOwn(workSlots, genre))).slice(0, 4)
          .map((entry) => <WorkTile key={entry.slug} entry={entry} locale={locale} />)}
      {!orderedWorks.length && <Link href={`/${locale}/works`}>{zh ? '浏览作品' : 'Browse works'}</Link>}
      {firstQuote && secondQuote && <Excerpt entry={firstQuote} locale={locale} area="mosaicLong" tone="mid" />}
      {secondQuote && <Excerpt entry={secondQuote} locale={locale} area="mosaicShort" tone="mid" />}
      {secondQuote && <Excerpt entry={secondQuote} locale={locale} area="mosaicClose" tone="mid" repeat />}
      {archive.quote && <blockquote className={styles.mosaicQuote}>{archive.quote}</blockquote>}
    </section>

    {leadExhibition && <section aria-label={zh ? '展览' : 'Exhibitions'} data-home-section="exhibitions" className={styles.exhibitions}>
      <Link className={styles.label} href={`/${locale}/timeline?types=exhibition`} style={{ gridArea: 'exhibitionLabel' }}>
        {zh ? '展览' : 'exhibition'}
      </Link>
      {exhibitionSlots.map(({ area, wide }, index) => {
        const entry = galleryLayout ? leadExhibition : shownExhibitions[index]
        if (!entry) return null
        const [poster, ...views] = entry.images
        const image = (wide ? views[0] : views.at(-1)) ?? poster
        return <ExhibitionTile key={area} entry={entry} image={image} locale={locale} area={area} wide={wide}
          gray={[2, 5, 7].includes(index)} repeat={galleryLayout && index !== 0 && index !== 2} />
      })}
    </section>}

    {firstQuote && <section aria-label={zh ? '文献' : 'Literature'} data-home-section="literature" className={styles.literature}>
      {archive.quote && <blockquote className={styles.literatureQuote}>{archive.quote}</blockquote>}
      <Link className={styles.literatureLabel} href={`/${locale}/timeline?types=article`}>{zh ? '文献' : 'literature'}</Link>
      {literatureSlots.map(({ area, long, tone }, index) => {
        const entry = quotes.length === 2 ? (long ? firstQuote : secondQuote) : quotes[index]
        return entry && <Excerpt key={area} entry={entry} locale={locale} area={area} tone={tone} repeat={quotes.length === 2 && index > 1} />
      })}
    </section>}

    {archive.studioLogo && <section aria-label={zh ? '工作室' : 'Studio'} data-home-section="studio" className={styles.studio}>
      <Link href={`/${locale}/about`}><WorkImage image={archive.studioLogo} sizes="(max-width: 760px) 34vw, 14vw" /></Link>
      {archive.studioEmail ? <a href={`mailto:${archive.studioEmail}`}>{zh ? '联系工作室' : 'Contact the studio'}</a> : <div aria-hidden="true" />}
    </section>}
  </div>
}

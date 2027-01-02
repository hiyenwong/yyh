import Link from 'next/link'
import { WorkImage } from '../../../components/archive/WorkImage'
import { MailIcon, StudioWechatDialog } from '../../../components/home/StudioWechatDialog'
import type { Locale } from '../../../i18n/locale'
import { belongsToGroup, exhibitionSlots, homeGenres, homeLimits, literatureSlots, portraitWork, workSlots, type HomeWorkGroup } from '../../../lib/content/home'
import { entryHref, type Archive, type ArchiveEntry, type ArchiveImage, type ArchiveQuote } from '../../../lib/content/types'
import styles from './home.module.css'

function selection(entries: ArchiveEntry[], slugs: string[] = []) {
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]))
  return slugs.flatMap((slug) => bySlug.get(slug) ?? [])
}

function facts(entry: ArchiveEntry) {
  return [...(entry.details ?? []), entry.dimensions, entry.date].filter(Boolean)
}

function Caption({ entry, note }: { entry: ArchiveEntry; note?: string }) {
  const lines = facts(entry)
  return <div className={styles.caption}>
    <strong>{entry.title}</strong>
    {(lines.length || !note ? lines : [note]).map((line, index) =>
      <span key={index}>{line}</span>)}
  </div>
}

function WorkTile({ entry, locale, area, note }: { entry: ArchiveEntry; locale: Locale; area?: string; note?: string }) {
  return <Link href={entryHref(locale, entry)} className={styles.workTile} prefetch={false} style={{ gridArea: area }}>
    {entry.images[0] && <div className={styles.workArt}><WorkImage image={entry.images[0]} /></div>}
    <Caption entry={entry} note={note} />
  </Link>
}

function Excerpt({ quote, area, tone, repeat }: { quote: ArchiveQuote; area: string; tone?: string; repeat?: boolean }) {
  const content = <>
    <span>{quote.text}</span>
    {quote.author && <cite>{quote.author}</cite>}
  </>
  return <blockquote className={styles.excerpt} style={{ gridArea: area }} data-tone={tone} data-repeat={repeat}>
    {!quote.href ? <div>{content}</div>
      : quote.href.startsWith('/') ? <Link href={quote.href} prefetch={false}>{content}</Link>
        : <a href={quote.href} rel="noreferrer">{content}</a>}
  </blockquote>
}

function HeroQuote({ quote, className }: { quote: ArchiveQuote; className: string }) {
  return <blockquote className={className}><span>{quote.text}</span>{quote.author && <cite>{quote.author}</cite>}</blockquote>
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

export function HomeView({ archive, locale }: { archive: Archive; locale: Locale }) {
  const zh = locale === 'zh'
  const works = archive.entries.filter((entry) => entry.type === 'artwork')
  const portrait = portraitWork(works)
  // The portrait has its own place, so the page does not also pick it for another one by itself.
  const others = works.filter((entry) => entry !== portrait)
  const featured = works.find(({ slug }) => slug === archive.featured) ?? others[0]
  const intro = archive.homeIntro ?? archive.intro
  const groupWorks = (group: HomeWorkGroup) => archive.homeWorks
    ? selection(others, archive.homeWorks[group])
    : others.filter((entry) => belongsToGroup(entry.genre ?? [], group))
  const exhibitions = archive.entries.filter((entry) => entry.type === 'exhibition')
  const shownExhibitions = archive.featuredExhibitions ? selection(exhibitions, archive.featuredExhibitions) : exhibitions
  const quotes = archive.featuredQuotes ?? []
  const [firstQuote, secondQuote] = quotes
  const [aboutLead] = archive.aboutQuotes ?? []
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
      {aboutLead && <HeroQuote quote={aboutLead} className={styles.heroQuote} />}
      {intro && <Link href={`/${locale}/about`} className={styles.heroExcerpt}><span>{intro}</span></Link>}
      {aboutLead && <HeroQuote quote={aboutLead} className={styles.heroReprise} />}
    </section>

    <section aria-label={zh ? '作品' : 'Works'} data-home-section="works" className={styles.mosaic}>
      {homeGenres.map((genre) => {
        const slots = workSlots[genre]
        const term = archive.terms.genre.find(({ slug }) => slug === genre)
        const group = groupWorks(genre).slice(0, slots.length)
        if (!term || !group.length) return null
        return <div key={genre} className={styles.group}>
          <Link className={styles.label} href={`/${locale}/works?genre=${genre}`} style={{ gridArea: genre }}>
            {term.name}<span>{zh ? '绘画' : 'painting'}</span>
          </Link>
          {group.map((entry, index) => <WorkTile key={entry.slug} entry={entry} locale={locale} area={slots[index]} />)}
          {genre === 'figure' && (portrait
            ? <WorkTile entry={portrait} locale={locale} area="portrait" note={portrait.images[0]?.caption} />
            : <div className={styles.workTile} style={{ gridArea: 'portrait' }} aria-hidden="true" data-portrait-empty>
              <div className={`${styles.workArt} ${styles.workArtEmpty}`} />
            </div>)}
        </div>
      })}
      {groupWorks('other').slice(0, homeLimits.otherWorks).map((entry) => <WorkTile key={entry.slug} entry={entry} locale={locale} />)}
      {!works.length && <Link href={`/${locale}/works`}>{zh ? '浏览作品' : 'Browse works'}</Link>}
      {firstQuote && secondQuote && <Excerpt quote={firstQuote} area="mosaicLong" tone="mid" />}
      {secondQuote && <Excerpt quote={secondQuote} area="mosaicShort" tone="mid" />}
      {secondQuote && <Excerpt quote={secondQuote} area="mosaicClose" tone="mid" repeat />}
      {aboutLead && <HeroQuote quote={aboutLead} className={styles.mosaicQuote} />}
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
      {aboutLead && <HeroQuote quote={aboutLead} className={styles.literatureQuote} />}
      <Link className={styles.literatureLabel} href={`/${locale}/timeline?types=article`}>{zh ? '文献' : 'literature'}</Link>
      {literatureSlots.map(({ area, long, tone }, index) => {
        const quote = quotes.length === 2 ? (long ? firstQuote : secondQuote) : quotes[index]
        return quote && <Excerpt key={area} quote={quote} area={area} tone={tone} repeat={quotes.length === 2 && index > 1} />
      })}
    </section>}

    {archive.studioLogo && <section aria-label={zh ? '工作室' : 'Studio'} data-home-section="studio" className={styles.studio}>
      <Link href={`/${locale}/about`} className={styles.studioLogoCard}>
        <span className={styles.studioLogoFrame}>
          <WorkImage image={archive.studioLogo} sizes="(max-width: 760px) 34vw, 16vw" />
        </span>
      </Link>
      {(archive.studioEmail || archive.studioWechatId || archive.studioWechatQr) ? (
        <div className={styles.studioContactCard}>
          <div className={styles.studioContacts}>
            {archive.studioEmail && (
              <a href={`mailto:${archive.studioEmail}`} className={styles.studioContactItem}>
                <MailIcon />
                <span>Email</span>
              </a>
            )}
            {(archive.studioWechatId || archive.studioWechatQr) && (
              <StudioWechatDialog
                locale={locale}
                wechatId={archive.studioWechatId}
                wechatQr={archive.studioWechatQr}
                triggerClassName={styles.studioContactItem}
              />
            )}
          </div>
        </div>
      ) : (
        <div aria-hidden="true" />
      )}
    </section>}
  </div>
}

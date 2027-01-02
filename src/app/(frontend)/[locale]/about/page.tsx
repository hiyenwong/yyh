import { pageMetadata, typeLabel } from '../../../../lib/content/metadata'
import { RichText } from '@payloadcms/richtext-lexical/react'
import { assertLocale } from '../../../../i18n/locale'
import { getArchive } from '../../../../lib/content/archive'
import { WorkImage } from '../../../../components/archive/ArchiveCard'
import type { ArchiveImage } from '../../../../lib/content/types'
import styles from '../../../../components/archive/archive.module.css'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '/about', typeLabel(locale, 'Biography', '简介'))
}

function PhotoSection({ section, title, photos, legacyText, priority }: {
  section: 'photograph' | 'collection'
  title: string
  photos: ArchiveImage[]
  legacyText?: string
  priority?: boolean
}) {
  if (!photos.length && !legacyText) return null
  return <section className={styles.aboutSection} data-section={section}>
    <h2>{title}</h2>
    {photos.length > 0 && <div className={styles.aboutGallery}>
      {photos.map((image, index) => <figure className={styles.aboutPhoto} key={image.url}>
        <div className={styles.aboutPhotoFrame}>
          <WorkImage image={image} priority={priority && index === 0} sizes="(max-width: 760px) 92vw, 44vw" />
        </div>
        {(image.caption || image.credit) && <figcaption className={styles.photoCaption}>
          {image.caption && <span>{image.caption}</span>}
          {image.credit && <span className={styles.photoCredit}>{image.credit}</span>}
        </figcaption>}
      </figure>)}
    </div>}
    {legacyText && <p className={styles.preline}>{legacyText}</p>}
  </section>
}

export default async function About({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  const archive = await getArchive(locale)
  const zh = locale === 'zh'
  const quotes = archive.aboutQuotes ?? []
  const showQuotes = quotes.length > 0 || Boolean(archive.quoteBody)
  return <section className={styles.aboutGrid}>
    <div className={styles.aboutBio}>
      <h1>{archive.aboutTitle ?? (zh ? '余友涵' : 'Yu Youhan')}</h1>
      {archive.biography ? <RichText data={archive.biography} /> : archive.bioText && <p>{archive.bioText}</p>}
    </div>
    {archive.portrait && <div className={styles.portrait}><WorkImage image={archive.portrait} priority sizes="(max-width: 760px) 92vw, 45vw" /></div>}
    <PhotoSection section="photograph" title={zh ? '摄影' : 'photograph'} photos={archive.aboutPhotos ?? []} priority />
    {showQuotes && <section className={styles.aboutQuote} data-section="quotes">
      <h2>{zh ? '语录' : 'quotes'}</h2>
      {quotes.map((quote) => <blockquote key={quote.key}>{quote.text}</blockquote>)}
      {archive.quoteBody && <RichText data={archive.quoteBody} />}
    </section>}
    <PhotoSection section="collection" title={zh ? '收藏' : 'collection'} photos={archive.collectionPhotos ?? []} legacyText={archive.collections} />
  </section>
}

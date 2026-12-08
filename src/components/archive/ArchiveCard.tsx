import Image from 'next/image'
import Link from 'next/link'
import type { Locale } from '../../i18n/locale'
import { entryHref, type ArchiveEntry, type ArchiveImage } from '../../lib/content/types'
import { WorkListLink } from './WorksScroll'
import styles from './archive.module.css'

export function WorkImage({ image, priority = false, sizes = '(max-width: 640px) 50vw, 25vw' }: {
  image: ArchiveImage
  priority?: boolean
  sizes?: string
}) {
  return <Image src={image.url} alt={image.alt} width={image.width} height={image.height}
    sizes={sizes} preload={priority} unoptimized={image.url.startsWith('/api/')} />
}

export function ArchiveCard({ entry, locale, href }: { entry: ArchiveEntry; locale: Locale; href?: string }) {
  const image = entry.images[0]
  const CardLink = href && entry.type === 'artwork' ? WorkListLink : Link
  return (
    <CardLink className={`${styles.card} ${entry.type === 'artwork' ? styles.artCard : ''}`}
      href={href ?? entryHref(locale, entry)}>
      {image && <div className={styles.cardImage}><WorkImage image={image} /></div>}
      <div className={styles.cardText}>
        <strong>{entry.title}</strong>
        {entry.date && <div>{entry.date}</div>}
        {entry.dimensions && <div>{entry.dimensions}</div>}
        {entry.type !== 'artwork' && entry.summary && <p>{entry.summary}</p>}
      </div>
    </CardLink>
  )
}

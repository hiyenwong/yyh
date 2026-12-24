import Link from 'next/link'
import type { Locale } from '../../i18n/locale'
import { entryHref, type ArchiveEntry } from '../../lib/content/types'
import { WorkListLink } from './WorksScroll'
import styles from './archive.module.css'

import { WorkImage } from './WorkImage'
export { WorkImage } from './WorkImage'

export function ArchiveCard({ entry, locale, href }: { entry: ArchiveEntry; locale: Locale; href?: string }) {
  const image = entry.images[0]
  const CardLink = href && entry.type === 'artwork' ? WorkListLink : Link
  return (
    <CardLink className={`${styles.card} ${entry.type === 'artwork' ? styles.artCard : ''}`}
      href={href ?? entryHref(locale, entry)} prefetch={false}>
      {image && <div className={styles.cardImage}><WorkImage image={image} /></div>}
      <div className={styles.cardText}>
        <strong>{entry.title}</strong>
        {entry.date && <div>{entry.date}</div>}
        {entry.type === 'artwork' && entry.details?.length ? <div>{entry.details.join(' / ')}</div> : null}
        {entry.dimensions && <div>{entry.dimensions}</div>}
        {entry.type !== 'artwork' && entry.summary && <p>{entry.summary}</p>}
      </div>
    </CardLink>
  )
}

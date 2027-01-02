import type { DefaultServerCellComponentProps } from 'payload'
import { adminMessage } from '../../i18n/admin'
import { fixedGenreText, isFixedGenre } from '../../lib/content/address-text'
import styles from './address.module.css'

// The address column of the taxonomy list marks the genres whose address is fixed.
export function TermSlugCell({ cellData, rowData, i18n }: DefaultServerCellComponentProps) {
  const slug = typeof cellData === 'string' ? cellData : '—'
  if (!isFixedGenre(rowData?.kind, cellData)) return <span>{slug}</span>
  return (
    <span className={styles.cell}>
      <span className={styles.lockIcon} aria-hidden="true" />
      {slug}
      <span className={styles.badge}>{adminMessage(i18n.language, fixedGenreText.badge.en, fixedGenreText.badge.zh)}</span>
    </span>
  )
}

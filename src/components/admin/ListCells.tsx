import type { DefaultServerCellComponentProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import type { ReactNode } from 'react'
import { formatPublishedAt } from '../../lib/content/dates'
import { formatDimensions } from '../../lib/content/dimensions'
import { exhibitionPeriod, exhibitionState, exhibitionStateLabels, studioToday } from '../../lib/content/exhibition-status'
import { CellLink } from './CellLink'
import { languages, publishedLanguages, readPath, sameValue, sharedFields, textPaths } from '../../lib/content/languages'
import styles from './exhibition-publication.module.css'

// Columns of a list that combine several fields of a record. Payload also renders a cell without a record, as a placeholder.
const empty = '—'
type Row = Record<string, unknown>
const record = (rowData: DefaultServerCellComponentProps['rowData'] | undefined): Row => rowData ?? {}

// Payload links the first column of a row to the record. Its own cells do that themselves; a column made here has to.
function Cell({ props, children }: { props: DefaultServerCellComponentProps; children: ReactNode }) {
  const { link, linkURL, payload, collectionSlug } = props
  const row = record(props.rowData)
  const id = row.id
  if (!link || (typeof id !== 'number' && typeof id !== 'string')) return <span>{children}</span>
  const href = linkURL ?? formatAdminURL({ adminRoute: payload.config.routes.admin, path: `/collections/${collectionSlug}/${id}`, relative: true })
  return <CellLink href={href} collectionSlug={collectionSlug} doc={row}>{children}</CellLink>
}

export function WorkDimensionsCell(props: DefaultServerCellComponentProps) {
  return <Cell props={props}>{formatDimensions(record(props.rowData)) ?? empty}</Cell>
}

export function ExhibitionVenueCell(props: DefaultServerCellComponentProps) {
  const row = record(props.rowData)
  const venue = typeof row.venue === 'string' ? row.venue : ''
  const city = typeof row.city === 'string' ? row.city : ''
  return <Cell props={props}>{venue && city ? `${venue}（${city}）` : venue || city || empty}</Cell>
}

export function PublishedAtCell(props: DefaultServerCellComponentProps) {
  const row = record(props.rowData)
  const rawDate = typeof row.publishedAt === 'string'
    ? row.publishedAt
    : typeof props.cellData === 'string' ? props.cellData : null
  const precision = typeof row.publishedAtPrecision === 'string' ? row.publishedAtPrecision : null
  const formatted = formatPublishedAt(rawDate, precision)
  const zh = props.i18n.language === 'zh'
  return <Cell props={props}>{formatted ?? (zh ? '未填写' : 'Not set')}</Cell>
}

export async function ExhibitionPeriodCell(props: DefaultServerCellComponentProps) {
  return <Cell props={props}>{exhibitionPeriod(record(props.rowData)) || empty}</Cell>
}

export async function ExhibitionStatusCell(props: DefaultServerCellComponentProps) {
  const row = record(props.rowData)
  const labels = exhibitionStateLabels[exhibitionState({
    status: typeof row._status === 'string' ? row._status : undefined,
    startDate: typeof row.startDate === 'string' ? row.startDate : undefined,
    endDate: typeof row.endDate === 'string' ? row.endDate : undefined,
  }, studioToday())]
  return <Cell props={props}><span data-exhibition-status>{props.i18n.language === 'zh' ? labels.zh : labels.en}</span></Cell>
}

// Compare complete content, not the list's selected columns or version timestamps. The live row survives
// version pruning; depth zero keeps relationship comparisons independent of populated document metadata.
export async function ExhibitionPublicationCell(props: DefaultServerCellComponentProps) {
  const id = record(props.rowData).id
  if (typeof id !== 'number') return <span>{empty}</span>
  const options = { collection: 'exhibitions' as const, id, locale: 'all' as const, fallbackLocale: false as const, depth: 0, overrideAccess: true }
  const [live, draft] = await Promise.all([
    props.payload.findByID({ ...options, draft: false }),
    props.payload.findByID({ ...options, draft: true }),
  ])
  const published = publishedLanguages(live._status).length > 0
  const fields = props.payload.collections.exhibitions.config.fields
  const changed = published && (
    sharedFields(fields).some(({ path, isReadOnly }) => !isReadOnly && !sameValue(readPath(live, path), readPath(draft, path)))
    || textPaths(fields).some((path) => languages.some((language) => !sameValue(readPath(live, `${path}.${language}`), readPath(draft, `${path}.${language}`))))
  )
  const zh = props.i18n.language === 'zh'
  return <Cell props={props}><span className={styles.status} data-publication-status>
    <span className="pill">{published ? (zh ? '已发布' : 'Published') : (zh ? '草稿' : 'Draft')}</span>
    {changed && <span className={`pill ${styles.changed}`} data-unpublished-changes>{zh ? '有未发布的修改' : 'Unpublished changes'}</span>}
  </span></Cell>
}

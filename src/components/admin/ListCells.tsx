import type { DefaultServerCellComponentProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import type { ReactNode } from 'react'
import { formatPublishedAt } from '../../lib/content/dates'
import { formatDimensions } from '../../lib/content/dimensions'
import { plainTextOfRichText } from '../../lib/content/body-merge'
import { exhibitionPeriod, exhibitionState, exhibitionStateLabels, studioToday } from '../../lib/content/exhibition-status'
import { isMediaSection, mediaSectionLabels } from '../../lib/media/usage'
import { CellLink } from './CellLink'
import { languages, publishedLanguages, readPath, sameValue, sharedFields, textPaths } from '../../lib/content/languages'
import styles from './exhibition-publication.module.css'
import mediaStyles from './media-list.module.css'

// Columns of a list that combine several fields of a record. Payload also renders a cell without a record, as a placeholder.
const empty = '—'
type Row = Record<string, unknown>
const record = (rowData: DefaultServerCellComponentProps['rowData'] | undefined): Row => rowData ?? {}
const nonEmpty = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const safeImageUrl = (value: unknown): string | undefined =>
  typeof value === 'string' && (value.startsWith('/') || value.startsWith('http://') || value.startsWith('https://'))
    ? value
    : undefined

// Payload links the first column of a row to the record. Its own cells do that themselves; a column made here has to.
function rowLinkHref(props: DefaultServerCellComponentProps, id: number | string): string {
  const adminRoute = props.payload?.config?.routes?.admin ?? '/admin'
  return props.linkURL ?? formatAdminURL({ adminRoute, path: `/collections/${props.collectionSlug}/${id}`, relative: true })
}

function Cell({ props, children, alwaysLink = false }: { props: DefaultServerCellComponentProps; children: ReactNode; alwaysLink?: boolean }) {
  const row = record(props.rowData)
  const id = row.id
  if ((!props.link && !alwaysLink) || (typeof id !== 'number' && typeof id !== 'string')) return <span>{children}</span>
  return <CellLink href={rowLinkHref(props, id)} collectionSlug={props.collectionSlug} doc={row}>{children}</CellLink>
}

export function WorkDimensionsCell(props: DefaultServerCellComponentProps) {
  return <Cell props={props}>{formatDimensions(record(props.rowData)) ?? empty}</Cell>
}

// A20 (HIY-65): the biography list shows the body as plain text, not the rich-text editor value.
// One column per language: "body" is the Chinese text of the list, "_other_body" the English copy beside it.
function biographyBody(props: DefaultServerCellComponentProps, path: 'body' | '_other_body', language: 'zh' | 'en') {
  const text = plainTextOfRichText(record(props.rowData)[path]).trim().replace(/\s+/g, ' ')
  const shown = text.length > 140 ? `${text.slice(0, 140)}…` : text
  return <Cell props={props} alwaysLink><span data-biography-body={language} lang={shown ? language : undefined} title={shown || undefined}>{shown || empty}</span></Cell>
}

export function BiographyBodyCell(props: DefaultServerCellComponentProps) {
  return biographyBody(props, 'body', 'zh')
}

export function BiographyEnglishBodyCell(props: DefaultServerCellComponentProps) {
  return biographyBody(props, '_other_body', 'en')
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

export function MediaThumbnailCell(props: DefaultServerCellComponentProps) {
  const row = record(props.rowData)
  const sizes = row.sizes && typeof row.sizes === 'object' ? row.sizes as Record<string, unknown> : undefined
  const thumbSize = sizes?.thumbnail && typeof sizes.thumbnail === 'object' ? sizes.thumbnail as Record<string, unknown> : undefined
  const src = safeImageUrl(thumbSize?.url) ?? safeImageUrl(row.thumbnailURL) ?? safeImageUrl(row.url)
  const filename = nonEmpty(row.filename) ?? ''
  const alt = nonEmpty(row.alt) ?? ''
  return <Cell props={props}><span className={mediaStyles.thumbnailCell} data-media-thumbnail>
    <span className={mediaStyles.thumbFrame}>
      {src
        // eslint-disable-next-line @next/next/no-img-element -- already a small admin derivative
        ? <img src={src} alt={alt || filename} width={44} height={44} loading="lazy" className={mediaStyles.thumbImg} />
        : <span className={mediaStyles.thumbEmpty} aria-hidden="true">{empty}</span>}
    </span>
    <span className={mediaStyles.filename} title={filename || undefined}>{filename || empty}</span>
  </span></Cell>
}

export function MediaCaptionCell(props: DefaultServerCellComponentProps) {
  const row = record(props.rowData)
  const zh = props.i18n?.language === 'zh'
  const zhText = nonEmpty(row.caption)
  const enText = nonEmpty(row._other_caption)
  const primary = zh ? (zhText ?? enText) : (enText ?? zhText)
  const secondary = zh
    ? (zhText && enText && enText !== zhText ? enText : null)
    : (enText && zhText && zhText !== enText ? zhText : null)
  return <Cell props={props} alwaysLink><span className={mediaStyles.captionCell} data-media-caption title={primary ?? undefined}>
    {primary ? <>
      <span className={mediaStyles.captionPrimary}>{primary}</span>
      {secondary && <span className={mediaStyles.captionSecondary}>{secondary}</span>}
    </> : <span>{empty}</span>}
  </span></Cell>
}

export function MediaUsedInCell(props: DefaultServerCellComponentProps) {
  const raw = props.cellData ?? record(props.rowData).usedIn
  const sections = Array.isArray(raw) ? raw.filter(isMediaSection) : []
  const zh = props.i18n?.language === 'zh'
  return <Cell props={props}>{sections.length
    ? <span className={mediaStyles.usedIn} data-media-used-in="used">
      {sections.map((section) => (
        <span key={section} className={`pill ${mediaStyles.sectionPill}`} data-media-section={section}>
          {zh ? mediaSectionLabels[section].zh : mediaSectionLabels[section].en}
        </span>
      ))}
    </span>
    : <span className={mediaStyles.unused} data-media-used-in="unused">{zh ? '未使用' : 'Unused'}</span>}</Cell>
}

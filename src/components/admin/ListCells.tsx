import type { DefaultServerCellComponentProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import type { ReactNode } from 'react'
import { formatDimensions } from '../../lib/content/dimensions'
import { exhibitionPeriod, exhibitionState, exhibitionStateLabels, studioToday } from '../../lib/content/exhibition-status'
import { CellLink } from './CellLink'
import { publishedLanguages } from '../../lib/content/languages'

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

// The list shows the latest draft. An exhibition that is public in any language is still shown to visitors as it
// was published, so its dates and status come from the public record itself, whatever the language of the list
// and however many drafts have been saved since (older versions are pruned, so history cannot be relied on).
async function publicRow({ rowData, payload, collectionSlug }: DefaultServerCellComponentProps): Promise<Row> {
  const row = record(rowData)
  if (row._status === 'published' || typeof row.id !== 'number') return row
  const live = await payload.findByID({
    collection: collectionSlug as 'exhibitions', id: row.id, draft: false, locale: 'all', fallbackLocale: false, depth: 0, overrideAccess: true,
  }).catch((err: unknown) => {
    // The list falls back to the draft it already has; the cause is kept here.
    payload.logger.error({ err, msg: `Could not read the public record of ${collectionSlug}/${row.id} for the list.` })
    return null
  })
  return live && publishedLanguages(live._status).length
    ? { ...row, _status: 'published', startDate: live.startDate, endDate: live.endDate }
    : row
}

export async function ExhibitionPeriodCell(props: DefaultServerCellComponentProps) {
  return <Cell props={props}>{exhibitionPeriod(await publicRow(props)) || empty}</Cell>
}

export async function ExhibitionStatusCell(props: DefaultServerCellComponentProps) {
  const row = await publicRow(props)
  const labels = exhibitionStateLabels[exhibitionState({
    status: typeof row._status === 'string' ? row._status : undefined,
    startDate: typeof row.startDate === 'string' ? row.startDate : undefined,
    endDate: typeof row.endDate === 'string' ? row.endDate : undefined,
  }, studioToday())]
  return <Cell props={props}><span data-exhibition-status>{props.i18n.language === 'zh' ? labels.zh : labels.en}</span></Cell>
}

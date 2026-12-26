import Link from 'next/link'
import type { DefaultServerCellComponentProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import type { ReactNode } from 'react'
import { formatDimensions } from '../../lib/content/dimensions'
import { exhibitionPeriod, exhibitionState, exhibitionStateLabels, studioToday } from '../../lib/content/exhibition-status'
import { publishedLanguages } from '../../lib/content/languages'

// Columns of a list that combine several fields of a record. Payload also renders a cell without a record, as a placeholder.
const empty = '—'
type Row = Record<string, unknown>
const record = (rowData: DefaultServerCellComponentProps['rowData'] | undefined): Row => rowData ?? {}

// Payload links the first column of a row to the record. Its own cells do that themselves; a column made here has to.
function Cell({ props, children }: { props: DefaultServerCellComponentProps; children: ReactNode }) {
  const { link, linkURL, payload, collectionSlug } = props
  const id = record(props.rowData).id
  if (!link || (typeof id !== 'number' && typeof id !== 'string')) return <span>{children}</span>
  const href = linkURL ?? formatAdminURL({ adminRoute: payload.config.routes.admin, path: `/collections/${collectionSlug}/${id}`, relative: true })
  return <Link href={href}>{children}</Link>
}

export function WorkDimensionsCell(props: DefaultServerCellComponentProps) {
  return <Cell props={props}>{formatDimensions(record(props.rowData)) ?? empty}</Cell>
}

// The list shows the latest draft. An exhibition that is public but has unpublished changes is still shown to
// visitors as it was published, so its dates and status come from that version.
async function publicRow({ rowData, payload, collectionSlug }: DefaultServerCellComponentProps): Promise<Row> {
  const row = record(rowData)
  if (row._status !== 'draft' || row._displayStatus !== 'changed' || typeof row.id !== 'number') return row
  const live = await payload.findByID({
    collection: collectionSlug as 'exhibitions', id: row.id, draft: false, locale: 'all', fallbackLocale: false, depth: 0, overrideAccess: true,
  })
  return publishedLanguages(live._status).length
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

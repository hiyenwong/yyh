import type { DefaultServerCellComponentProps } from 'payload'
import { formatDimensions } from '../../lib/content/dimensions'
import { exhibitionPeriod, exhibitionState, exhibitionStateLabels, studioToday } from '../../lib/content/exhibition-status'

// Columns of a list that combine several fields of a record. Payload also renders a cell without a record, as a placeholder.
const empty = '—'
const record = (rowData: DefaultServerCellComponentProps['rowData'] | undefined) => rowData ?? {}

export function WorkDimensionsCell({ rowData }: DefaultServerCellComponentProps) {
  return <span>{formatDimensions(record(rowData)) ?? empty}</span>
}

export function ExhibitionPeriodCell({ rowData }: DefaultServerCellComponentProps) {
  return <span>{exhibitionPeriod(record(rowData)) || empty}</span>
}

export function ExhibitionStatusCell({ rowData, i18n }: DefaultServerCellComponentProps) {
  const labels = exhibitionStateLabels[exhibitionState({ ...record(rowData), status: record(rowData)._status }, studioToday())]
  return <span data-exhibition-status>{i18n.language === 'zh' ? labels.zh : labels.en}</span>
}

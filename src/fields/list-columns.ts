import type { Field } from 'payload'
import { adminLabel } from '../i18n/admin'

// A column that only exists in the list, made from other fields of the record. It has no form input and stores nothing.
function listColumn(name: string, en: string, zh: string, cell: string): Field {
  return { name, label: adminLabel(en, zh), type: 'ui', admin: { components: { Cell: `/components/admin/ListCells#${cell}` }, disableBulkEdit: true } }
}

export const workDimensionsColumn = listColumn('dimensions', 'Dimensions', '尺寸', 'WorkDimensionsCell')
export const exhibitionVenueColumn = listColumn('exhibitionVenue', 'Venue', '举办场所', 'ExhibitionVenueCell')
export const exhibitionPeriodColumn = listColumn('period', 'Period', '展期', 'ExhibitionPeriodCell')
export const exhibitionStatusColumn = listColumn('exhibitionStatus', 'Status', '状态', 'ExhibitionStatusCell')

export const exhibitionPublicationColumn = listColumn('publicationStatus', 'Publication Status', '发布状态', 'ExhibitionPublicationCell')

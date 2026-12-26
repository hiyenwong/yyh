import type { Field } from 'payload'
import { adminLabel } from '../i18n/admin'

// A column that only exists in the list, made from other fields of the record. It has no form input and stores nothing.
function listColumn(name: string, en: string, zh: string, cell: string): Field {
  return { name, label: adminLabel(en, zh), type: 'ui', admin: { components: { Cell: `/components/admin/ListCells#${cell}` }, disableBulkEdit: true } }
}

export const workDimensionsColumn = listColumn('dimensions', 'Dimensions', '尺寸', 'WorkDimensionsCell')
export const exhibitionPeriodColumn = listColumn('period', 'Period', '起止时间', 'ExhibitionPeriodCell')
export const exhibitionStatusColumn = listColumn('exhibitionStatus', 'Exhibition Status', '展览状态', 'ExhibitionStatusCell')

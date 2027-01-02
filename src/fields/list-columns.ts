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
// `mediaThumbnail` (not `thumbnail`): the upload `sizes.thumbnail` group is hoisted to a top-level
// field of the same name when the list columns are flattened, which would duplicate the column.
export const mediaThumbnailColumn = listColumn('mediaThumbnail', 'Thumbnail', '缩略图', 'MediaThumbnailCell')
export const mediaCaptionColumn = listColumn('mediaCaption', 'Caption', '图片说明', 'MediaCaptionCell')
// `bodyPreview` (not `body`): the rich-text body stays out of the list; this column shows its plain text.
// Chinese and English side by side (Stitch board 06); a list is always read in Chinese, see ListLanguage.
export const biographyBodyColumn = listColumn('bodyPreview', 'Body — Chinese', '正文—中文', 'BiographyBodyCell')
export const biographyEnglishBodyColumn = listColumn('bodyPreviewEn', 'Body — English', '正文—英文', 'BiographyEnglishBodyCell')

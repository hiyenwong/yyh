import type { GroupField } from 'payload'
import { adminLabel } from '../i18n/admin'

export const seoField: GroupField = {
  name: 'seo',
  label: adminLabel('Seo', '搜索引擎优化'),
  type: 'group',
  fields: [
    { name: 'title', label: adminLabel('Title', '标题'), type: 'text', localized: true },
    { name: 'description', label: adminLabel('Description', '描述'), type: 'textarea', localized: true },
    { name: 'image', label: adminLabel('Image', '图片'), type: 'upload', relationTo: 'media' },
  ],
}

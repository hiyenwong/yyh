import { FixedToolbarFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import { maintainBodySearchText } from '../fields/body-search-text'
import { checkDate, dateFields } from '../fields/date'
import { biographyBodyColumn, biographyEnglishBodyColumn } from '../fields/list-columns'
import { editorialFields } from '../fields/publishing'
import { retiredAdmin, retiredImageAdmin } from '../fields/retired'
import { adminLabel, adminOption } from '../i18n/admin'
import { canManage } from '../access/collections'
import { bilingualCollection } from './bilingual'

// 生平事件（后台反馈 A20–A24；HIY-65）：日期 → 类型 → 正文，没有标题，也不再编辑图片与排序。
// 标题、摘要、图片与排序是退役字段，数据保留在库中（零 admin.hidden，DC-012）；摘要与无正文事件的标题
// 经迁移并入正文（body_backup 留底）。类型 brief/biography 的存量数据一律 biography，本批不影响前台。
// 网址标识没有标题可取，由 setSlug 给随机值（自动生成规则见 HIY-67）。
export const BiographyEvents = bilingualCollection({
  slug: 'biographyEvents', isPaired: true,
  labels: { singular: adminLabel('Biography Event', '生平事件'), plural: adminLabel('Biography Events', '生平事件') },
  defaultColumns: ['year', 'type', 'bodyPreview', 'bodyPreviewEn', '_status'],
  // 日期按文字匹配即可按年份搜到；年份列是数字，模糊匹配会退化成等值查询。
  searchFields: ['dateValue', 'searchText', 'searchText.en'],
  requiredTitle: false,
  titleField: 'year',
  hooks: { beforeChange: [checkDate, maintainBodySearchText] },
  contentFields: editorialFields.filter((field) => !('name' in field) || !['summary', 'body'].includes(field.name)),
  retire: ['title', 'summary'],
  fields: [
    ...dateFields,
    {
      name: 'type', label: adminLabel('Type', '类型'), type: 'select', required: true, defaultValue: 'biography',
      options: [adminOption('brief', 'Brief', '简要'), adminOption('biography', 'Biography', '生平')],
    },
    {
      name: 'body', label: adminLabel('Body', '正文'), type: 'richText', localized: true, required: true,
      // A22：工具栏常显，但没有插图（upload/relationship）。
      editor: lexicalEditor({
        features: ({ defaultFeatures }) => [
          ...defaultFeatures.filter((feature) => feature.key !== 'upload' && feature.key !== 'relationship'),
          FixedToolbarFeature(),
        ],
      }),
    },
    // A22：摘要已并入正文，数据保留作备份，发布只认正文。
    { name: 'summary', label: adminLabel('Summary', '摘要'), type: 'textarea', localized: true, admin: retiredAdmin },
    // 摘要并入正文时原正文写入此处（HIY-65 迁移与 article body merge 同款留底）。
    {
      name: 'bodyBackup', label: adminLabel('Body Backup', '正文备份'), type: 'json',
      admin: { ...retiredAdmin, custom: { system: true } },
      access: { read: ({ req }) => canManage(req.user, 'biographyEvents') },
    },
    {
      name: 'searchText', label: adminLabel('Body', '正文'), type: 'textarea', localized: true,
      admin: { ...retiredAdmin, custom: { system: true } },
      access: { read: ({ req }) => canManage(req.user, 'biographyEvents'), create: () => false, update: () => false },
    },
    // A24：图片与排序不再编辑。仍关联图片的事件保留「移除图片」入口，公开中的事件继续保护该图片不被删除。
    { name: 'image', label: adminLabel('Image', '图片'), type: 'upload', relationTo: 'media', hasMany: false, admin: retiredImageAdmin },
    { name: 'sortOrder', label: adminLabel('Sort Order', '排序'), type: 'number', defaultValue: 0, admin: retiredAdmin },
    biographyBodyColumn, biographyEnglishBodyColumn,
  ],
}, [
  { path: 'dateValue', label: adminLabel('date', '日期') },
  { path: 'body', label: adminLabel('body', '正文') },
])

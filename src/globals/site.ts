import type { GlobalConfig } from 'payload'
import { adminLabel } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { guardManagedOperations, manageAccess } from '../access/collections'
import { seoField } from '../fields/seo'
import { checkPairedLanguage, languagePairs, refusePairedPublication, rememberPair, savePairedLanguage } from '../fields/language-pair'

const immediate = {
  admin: { components: { elements: { beforeDocumentControls: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguagePair#LanguagePair', '/components/admin/SavedAtOnce#SavedAtOnce'], SaveButton: '/components/admin/SaveAtOnce#SaveAtOnce' } } },
  hooks: { beforeOperation: [rememberPair], beforeChange: [refusePairedPublication('immediate'), checkPairedLanguage('immediate')], afterChange: [savePairedLanguage('immediate')] },
} satisfies Partial<GlobalConfig>

export const AboutPage: GlobalConfig = {
  slug: 'aboutPage',
  label: adminLabel('About Page', '简介设置'),
  access: { read: () => true, update: manageAccess('aboutPage') },
  ...immediate,
  hooks: { ...immediate.hooks, beforeOperation: [guardManagedOperations('aboutPage'), rememberPair] },
  fields: languagePairs([
    { name: 'title', label: adminLabel('Title', '标题'), type: 'text', localized: true },
    { name: 'portrait', label: adminLabel('Portrait', '肖像'), type: 'upload', relationTo: 'media' },
    { name: 'photos', label: adminLabel('Photos', '照片'), type: 'upload', relationTo: 'media', hasMany: true },
    { name: 'biography', label: adminLabel('Biography', '生平正文'), type: 'richText', localized: true },
    {
      name: 'quoteBody', label: adminLabel('Quotes body', '语录正文'), type: 'richText', localized: true,
      admin: { description: adminLabel(
        'Use at most one picture with short text. Pictures are shown on their own line at a limited size; if there is too much content, the quotes panel becomes taller than the other panels.',
        '建议最多放 1 张图，并配简短文字。图片单独一行并限制尺寸；内容过多时，语录面板会比其他面板更高。',
      ) },
    },
    { name: 'quote', label: adminLabel('Quote', '语录'), type: 'textarea', localized: true },
    { name: 'collections', label: adminLabel('Collections', '馆藏'), type: 'textarea', localized: true },
  ]),
}

export const SiteSettings: GlobalConfig = {
  slug: 'siteSettings',
  label: adminLabel('Site Settings', '站点设置'),
  access: { read: () => true, update: isAdmin },
  ...immediate,
  hooks: { ...immediate.hooks, beforeOperation: [guardManagedOperations('siteSettings'), rememberPair] },
  fields: languagePairs([
    {
      name: 'socialLinks',
      label: adminLabel('Social Links', '社交链接'), type: 'array',
      labels: { singular: adminLabel('Social Link', '社交链接'), plural: adminLabel('Social Links', '社交链接') },
      admin: { components: { RowLabel: '/components/admin/SocialLinkRowLabel#SocialLinkRowLabel' } },
      fields: [{ name: 'label', label: adminLabel('Label', '名称'), type: 'text', localized: true }, { name: 'url', label: adminLabel('URL', '网址'), type: 'text' }],
    },
    seoField,
  ]),
}

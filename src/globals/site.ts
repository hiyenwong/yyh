import type { GlobalConfig } from 'payload'
import { adminLabel } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { guardManagedOperations, manageAccess } from '../access/collections'
import { seoField } from '../fields/seo'
import { publishedQuotes } from '../fields/home'
import { validateAboutQuotes } from '../fields/about-quotes'
import { retiredAdmin } from '../fields/retired'
import { storeFilesAsUploads } from '../fields/upload-relationships'
import { checkPairedLanguage, languagePairs, refusePairedPublication, rememberPair, savePairedLanguage } from '../fields/language-pair'

const immediate = {
  admin: { components: { elements: { beforeDocumentControls: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguagePair#LanguagePair', '/components/admin/SavedAtOnce#SavedAtOnce'], SaveButton: '/components/admin/SaveAtOnce#SaveAtOnce' } } },
  hooks: { beforeOperation: [rememberPair], beforeChange: [refusePairedPublication('immediate'), storeFilesAsUploads, checkPairedLanguage('immediate')], afterChange: [savePairedLanguage('immediate')] },
} satisfies Partial<GlobalConfig>

export const AboutPage: GlobalConfig = {
  slug: 'aboutPage',
  label: adminLabel('About Page', '简介设置'),
  access: { read: () => true, update: manageAccess('aboutPage') },
  ...immediate,
  hooks: { ...immediate.hooks, beforeOperation: [guardManagedOperations('aboutPage'), rememberPair] },
  fields: languagePairs([
    // The reason a save was refused for a withdrawn quote, above the whole form (HIY-128). No data of its own.
    { name: 'withdrawnQuotesAlert', type: 'ui', admin: { disableListColumn: true, components: { Field: '/components/admin/AboutQuotes#AboutQuotesAlert' } } },
    { name: 'title', label: adminLabel('Title', '标题'), type: 'text', localized: true },
    { name: 'portrait', label: adminLabel('Portrait', '肖像'), type: 'upload', relationTo: 'media' },
    { name: 'biography', label: adminLabel('Biography', '生平正文'), type: 'richText', localized: true },
    {
      name: 'quotes', label: adminLabel('Quotes', '语录'), type: 'relationship', relationTo: 'quotes', hasMany: true,
      filterOptions: publishedQuotes, validate: validateAboutQuotes,
      admin: {
        components: { afterInput: ['/components/admin/AboutQuotes#WithdrawnAboutQuotes'] },
        description: adminLabel(
          'Shown on the about page as plain text, without author names or pictures. Only published quotes can be selected.',
          '在简介页以纯文字显示，不显示署名与图片。只能选择已发布的金句。',
        ),
      },
    },
    { name: 'photos', label: adminLabel('Photographs', '摄影'), type: 'upload', relationTo: 'media', hasMany: true },
    {
      name: 'collectionPhotos', label: adminLabel('Collection', '收藏'), type: 'upload', relationTo: 'media', hasMany: true,
      admin: { description: adminLabel('Shown in the collection section below the photographs.', '显示在摄影区下方的收藏区。') },
    },
    {
      name: 'quoteBody', label: adminLabel('Quotes body', '语录正文'), type: 'richText', localized: true,
      admin: {
        ...retiredAdmin,
        description: adminLabel(
          'Retired: the about page shows the selected quotes instead. Existing content with a picture or unmatched paragraphs stays visible until it is migrated by hand.',
          '已停用：简介页改为显示所选金句。含图片或段数不匹配的旧内容在人工迁移前继续显示。',
        ),
      },
    },
    { name: 'quote', label: adminLabel('Quote', '语录'), type: 'textarea', localized: true, admin: { ...retiredAdmin, description: adminLabel('Retired: the first selected quote above is shown instead.', '已停用：改为显示上方所选的第一条金句。') } },
    { name: 'collections', label: adminLabel('Collections', '馆藏'), type: 'textarea', localized: true, admin: { ...retiredAdmin, description: adminLabel('Retired: plain-text collections stay appended below the collection pictures until they are migrated by hand.', '已停用：旧纯文字馆藏会追加在收藏图片下方，直至人工迁移。') } },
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

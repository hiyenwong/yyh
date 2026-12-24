import type { GlobalConfig } from 'payload'
import { adminLabel } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { isAuthenticated } from '../access/isAuthenticated'
import { seoField } from '../fields/seo'

export const AboutPage: GlobalConfig = {
  slug: 'aboutPage',
  label: adminLabel('About Page', '简介设置'),
  access: { read: () => true, update: isAuthenticated },
  fields: [
    { name: 'title', label: adminLabel('Title', '标题'), type: 'text', localized: true },
    { name: 'portrait', label: adminLabel('Portrait', '肖像'), type: 'upload', relationTo: 'media' },
    { name: 'photos', label: adminLabel('Photos', '照片'), type: 'upload', relationTo: 'media', hasMany: true },
    { name: 'biography', label: adminLabel('Biography', '生平正文'), type: 'richText', localized: true },
    { name: 'quoteBody', label: adminLabel('Quotes body', '语录正文'), type: 'richText', localized: true },
    { name: 'quote', label: adminLabel('Quote', '语录'), type: 'textarea', localized: true },
    { name: 'collections', label: adminLabel('Collections', '馆藏'), type: 'textarea', localized: true },
  ],
}

export const SiteSettings: GlobalConfig = {
  slug: 'siteSettings',
  label: adminLabel('Site Settings', '站点设置'),
  access: { read: () => true, update: isAdmin },
  fields: [
    {
      name: 'socialLinks',
      label: adminLabel('Social Links', '社交链接'), type: 'array',
      fields: [{ name: 'label', label: adminLabel('Label', '名称'), type: 'text', localized: true }, { name: 'url', label: adminLabel('URL', '网址'), type: 'text' }],
    },
    seoField,
  ],
}

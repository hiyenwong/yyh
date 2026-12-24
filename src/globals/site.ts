import type { GlobalConfig } from 'payload'
import { adminLabel } from '../i18n/admin'
import { isAdmin } from '../access/isAdmin'
import { isAuthenticated } from '../access/isAuthenticated'
import { seoField } from '../fields/seo'

export const HomePage: GlobalConfig = {
  slug: 'homePage',
  label: adminLabel('Home Page', '首页设置'),
  access: { read: () => true, update: isAuthenticated },
  fields: [
    { name: 'briefYear', label: adminLabel('Brief year', '简介年份'), type: 'text' },
    { name: 'introduction', label: adminLabel('Introduction', '简介'), type: 'textarea', localized: true },
    { name: 'featuredArtwork', label: adminLabel('Featured Artwork', '首屏代表作'), type: 'relationship', relationTo: 'artworks', filterOptions: { _status: { equals: 'published' } } },
    { name: 'featuredWorks', label: adminLabel('Featured Works', '精选作品'), type: 'relationship', relationTo: 'artworks', hasMany: true, filterOptions: { _status: { equals: 'published' } } },
    { name: 'featuredPortrait', label: adminLabel('Featured Portrait', '精选肖像'), type: 'upload', relationTo: 'media' },
    { name: 'featuredExhibitions', label: adminLabel('Featured Exhibitions', '精选展览'), type: 'relationship', relationTo: 'exhibitions', hasMany: true, filterOptions: { _status: { equals: 'published' } } },
    { name: 'quotes', label: adminLabel('Quotes', '文献引文'), type: 'relationship', relationTo: 'articles', hasMany: true, filterOptions: { _status: { equals: 'published' } } },
  ],
}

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
    { name: 'studioEmail', label: adminLabel('Studio Email', '工作室邮箱'), type: 'email' },
    { name: 'studioLogo', label: adminLabel('Studio Logo', '工作室标志'), type: 'upload', relationTo: 'media' },
    {
      name: 'socialLinks',
      label: adminLabel('Social Links', '社交链接'), type: 'array',
      fields: [{ name: 'label', label: adminLabel('Label', '名称'), type: 'text', localized: true }, { name: 'url', label: adminLabel('URL', '网址'), type: 'text' }],
    },
    seoField,
  ],
}

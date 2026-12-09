import type { GlobalConfig } from 'payload'
import { isAdmin } from '../access/isAdmin'
import { isAuthenticated } from '../access/isAuthenticated'
import { seoField } from '../fields/seo'

export const HomePage: GlobalConfig = {
  slug: 'homePage',
  access: { read: () => true, update: isAuthenticated },
  fields: [
    { name: 'introduction', type: 'textarea', localized: true },
    { name: 'featuredArtwork', type: 'relationship', relationTo: 'artworks', filterOptions: { _status: { equals: 'published' } } },
    { name: 'featuredWorks', type: 'relationship', relationTo: 'artworks', hasMany: true, filterOptions: { _status: { equals: 'published' } } },
    { name: 'featuredPortrait', type: 'upload', relationTo: 'media' },
    { name: 'featuredExhibitions', type: 'relationship', relationTo: 'exhibitions', hasMany: true, filterOptions: { _status: { equals: 'published' } } },
    { name: 'quotes', type: 'relationship', relationTo: 'articles', hasMany: true, filterOptions: { _status: { equals: 'published' } } },
  ],
}

export const AboutPage: GlobalConfig = {
  slug: 'aboutPage',
  access: { read: () => true, update: isAuthenticated },
  fields: [
    { name: 'title', type: 'text', localized: true },
    { name: 'portrait', type: 'upload', relationTo: 'media' },
    { name: 'photos', type: 'upload', relationTo: 'media', hasMany: true },
    { name: 'biography', type: 'richText', localized: true },
    { name: 'quote', type: 'textarea', localized: true },
    { name: 'collections', type: 'textarea', localized: true },
  ],
}

export const SiteSettings: GlobalConfig = {
  slug: 'siteSettings',
  access: { read: () => true, update: isAdmin },
  fields: [
    { name: 'studioEmail', type: 'email' },
    { name: 'studioLogo', type: 'upload', relationTo: 'media' },
    {
      name: 'socialLinks', type: 'array',
      fields: [{ name: 'label', type: 'text', localized: true }, { name: 'url', type: 'text' }],
    },
    seoField,
  ],
}

import { resolve } from 'node:path'
import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { en } from '@payloadcms/translations/languages/en'
import { zh } from '@payloadcms/translations/languages/zh'
import { buildConfig } from 'payload'
import sharp from 'sharp'
import { mediaCollection } from './collections/Media'
import { TaxonomyTerms } from './collections/TaxonomyTerms'
import { maxUploadBytes } from './lib/media/validate-upload'
import { Articles, BiographyEvents, Exhibitions, Publications } from './collections/Editorial'
import { HomePage } from './globals/home'
import { AboutPage, SiteSettings } from './globals/site'
import { Artworks } from './collections/Artworks'
import { Quotes } from './collections/Quotes'
import { TranslationReviews } from './collections/TranslationReviews'
import { Users } from './collections/Users'
import { getEnv } from './lib/env'

const env = getEnv()
const secret = process.env.PAYLOAD_SECRET
const previewSecret = process.env.PREVIEW_SECRET
if (!secret || secret.length < 32) throw new Error('PAYLOAD_SECRET must contain at least 32 characters')
if (!previewSecret || previewSecret.length < 32) throw new Error('PREVIEW_SECRET must contain at least 32 characters')

const siteUrl = new URL(process.env.SITE_URL ?? 'http://localhost:3000')
if (!['https:', 'http:'].includes(siteUrl.protocol) || siteUrl.search || siteUrl.hash || (siteUrl.pathname !== '/' && siteUrl.pathname.endsWith('/'))) {
  throw new Error('SITE_URL must be an HTTP or HTTPS origin with an optional base path')
}
const isIpAddress = /^\d{1,3}(\.\d{1,3}){3}$/.test(siteUrl.hostname)
  || siteUrl.hostname === 'localhost'
  || siteUrl.hostname === '[::1]'
if (env.APP_ENV === 'production' && siteUrl.protocol !== 'https:' && !isIpAddress) {
  throw new Error('Production SITE_URL must use HTTPS unless it is an IP address')
}

export default buildConfig({
  secret,
  serverURL: siteUrl.origin,
  cors: [siteUrl.origin],
  csrf: [siteUrl.origin],
  admin: {
    user: Users.slug,
    components: {
      actions: ['/components/admin/ViewWebsite#ViewWebsite', '/components/admin/AdminLanguage#AdminLanguage', '/components/admin/NarrowBar#NarrowBar'],
      afterDashboard: ['/components/admin/SiteVersion#SiteVersion'],
      beforeLogin: ['/components/admin/AdminLanguage#AdminLanguage'],
    },
    importMap: { baseDir: resolve('src') },
  },
  i18n: { supportedLanguages: { en, zh }, fallbackLanguage: 'en' },
  localization: {
    locales: [{ code: 'en', label: 'English' }, { code: 'zh', label: '简体中文' }],
    defaultLocale: 'en',
    fallback: true,
  },
  // Lets a collection publish each language separately (versions.drafts.localizeStatus).
  experimental: { localizeStatus: true },
  editor: lexicalEditor(),
  // The array order is the order of the dashboard cards and the sidebar (admin feedback A01).
  collections: [Artworks, TaxonomyTerms, Exhibitions, Articles, Publications, BiographyEvents, mediaCollection(env.MEDIA_DIR), Quotes, Users, TranslationReviews],
  globals: [HomePage, AboutPage, SiteSettings],
  sharp,
  // The form sends each text four times, so a long bilingual body is far above the default size of one field (1 MiB).
  upload: { limits: { fileSize: maxUploadBytes, fieldSize: 8 * 1024 * 1024 }, abortOnLimit: true },
  db: sqliteAdapter({
    client: { url: env.DATABASE_URL },
    migrationDir: resolve('src/migrations'),
    push: false,
  }),
  typescript: { outputFile: resolve('src/payload-types.ts') },
})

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
import { AutosaveSandbox } from './collections/AutosaveSandbox'
import { TranslationReviews } from './collections/TranslationReviews'
import { Users } from './collections/Users'
import { EmailSettings } from './globals/EmailSettings'
import { getEnv } from './lib/env'
import { localizeLockError } from './lib/payload/lock-message'
import { nameValidatedLanguage } from './lib/payload/validation-labels'
import { withEmptyBodyRefusal, withEmptyGlobalBodyRefusal } from './lib/payload/empty-body'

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
  hooks: { afterError: [localizeLockError, nameValidatedLanguage] },
  serverURL: siteUrl.origin,
  cors: [siteUrl.origin],
  csrf: [siteUrl.origin],
  admin: {
    user: Users.slug,
    components: {
      actions: ['/components/admin/ViewWebsite#ViewWebsite', '/components/admin/AdminLanguage#AdminLanguage', '/components/admin/NarrowBar#NarrowBar'],
      beforeDashboard: ['/components/admin/AssignmentDashboard#AssignmentDashboard'],
      afterDashboard: ['/components/admin/SiteVersion#SiteVersion', '/components/admin/EmailSettingsLink#EmailSettingsLink'],
      afterNavLinks: ['/components/admin/EmailSettingsNavLink#EmailSettingsNavLink'],
      beforeLogin: ['/components/admin/AdminLanguage#AdminLanguage'],
      views: {
        login: { Component: '/components/admin/mfa/MfaLogin#MfaLogin' },
        forgot: { Component: '/components/admin/mfa/MfaForgot#MfaForgot' },
        mfaSetup: { Component: '/components/admin/mfa/MfaSetup#MfaSetup', path: '/mfa-setup' },
        emailSettings: { Component: '/components/admin/email/EmailSettingsView#EmailSettingsView', path: '/email-settings' },
      },
    },
    importMap: { baseDir: resolve('src') },
  },
  i18n: {
    supportedLanguages: { en, zh },
    fallbackLanguage: 'en',
    // The add button of an array names what it adds: "+ 添加社交链接" reads as the design has it.
    translations: { zh: { fields: { addLabel: '+ 添加{{label}}' } } },
  },
  localization: {
    locales: [{ code: 'en', label: 'English' }, { code: 'zh', label: '简体中文' }],
    defaultLocale: 'en',
    fallback: true,
  },
  // Lets a collection publish each language separately (versions.drafts.localizeStatus).
  experimental: { localizeStatus: true },
  editor: lexicalEditor(),
  // The array order is the order of the dashboard cards and the sidebar (admin feedback A01).
  collections: [Artworks, TaxonomyTerms, Exhibitions, Articles, Publications, BiographyEvents, mediaCollection(env.MEDIA_DIR), Quotes, AutosaveSandbox, Users, TranslationReviews].map(withEmptyBodyRefusal),
  globals: [HomePage, AboutPage, SiteSettings, EmailSettings].map(withEmptyGlobalBodyRefusal),
  sharp,
  // The form sends each text four times, so a long bilingual body is far above the default size of one field (1 MiB).
  upload: { limits: { fileSize: maxUploadBytes, fieldSize: 8 * 1024 * 1024 }, abortOnLimit: true },
  db: sqliteAdapter({
    client: { url: env.DATABASE_URL },
    migrationDir: resolve('src/migrations'),
    push: false,
    // HIY-70: WAL 让读写互不阻塞（部署迁移期间前台读不被卡）；busy_timeout 是连接级等锁
    // 初值 5000ms，隔离验证通过后定为生产值。journal_size_limit 不传：适配器仅首次切换时
    // 设置该 PRAGMA，重连后失效，增长由 checkpoint 时机与监控兜底（见 docs/hiy-70 方案）。
    busyTimeout: 5_000,
    wal: true,
  }),
  typescript: { outputFile: resolve('src/payload-types.ts') },
})

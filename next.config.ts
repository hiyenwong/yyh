import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'
import packageInfo from './package.json' with { type: 'json' }
import { publicLocales, isPublicLocale } from './src/i18n/public-locales'
import { shortCommit } from './src/lib/release'
import { scopeClientHintHeadersToAdmin } from './src/lib/http/client-hints'

const siteUrl = process.env.SITE_URL ? new URL(process.env.SITE_URL) : null
const basePath = process.env.BASE_PATH ?? (siteUrl && siteUrl.pathname !== '/' ? siteUrl.pathname.replace(/\/+$/, '') : '')

const config: NextConfig = {
  ...(basePath ? { basePath } : {}),
  typescript: {
    tsconfigPath: 'tsconfig.build.json',
    ignoreBuildErrors: process.env.NEXT_SKIP_TYPECHECK === '1',
  },
  env: { SITE_VERSION: packageInfo.version, SITE_COMMIT: shortCommit(process.cwd()), SITE_BASE_PATH: basePath, SITE_PUBLIC_LOCALES: publicLocales.join(',') },
  images: { imageSizes: [32, 48, 64, 96, 128, 256, 384, 480], deviceSizes: [640, 704, 750, 828, 1080, 1200, 1920, 2048, 3840] },
  async headers() {
    return [{
      source: '/:locale/preview/:path*',
      headers: [
        { key: 'Cache-Control', value: 'private, no-store' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ],
    }]
  },
  async redirects() {
    const toEnglish = isPublicLocale('zh') ? [] : [
      // Chinese pages are not shown for now. Draft previews stay reachable: the admin opens them in Chinese.
      { source: '/zh', destination: '/en', permanent: false },
      { source: '/zh/:path((?!preview(?:/|$)).*)', destination: '/en/:path', permanent: false },
    ]
    return [{ source: '/', destination: '/en', permanent: false }, ...toEnglish]
  },
}
const payloadConfig = withPayload(config)
const payloadHeaders = payloadConfig.headers

const nextConfig: NextConfig = {
  ...payloadConfig,
  ...(payloadHeaders ? { headers: async () => scopeClientHintHeadersToAdmin(await payloadHeaders()) } : {}),
}

export default nextConfig

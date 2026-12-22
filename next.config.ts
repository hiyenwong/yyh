import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'

const siteUrl = process.env.SITE_URL ? new URL(process.env.SITE_URL) : null
const basePath = process.env.BASE_PATH ?? (siteUrl && siteUrl.pathname !== '/' ? siteUrl.pathname.replace(/\/+$/, '') : '')

const config: NextConfig = {
  ...(basePath ? { basePath } : {}),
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
    return [{ source: '/', destination: '/en', permanent: false }]
  },
}
export default withPayload(config)

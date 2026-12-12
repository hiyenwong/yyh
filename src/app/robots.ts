import type { MetadataRoute } from 'next'
import { siteBasePath, siteOrigin } from '../lib/content/metadata'

export const dynamic = 'force-dynamic'

export default function robots(): MetadataRoute.Robots {
  if (process.env.CONTENT_SOURCE === 'fixture') return { rules: { userAgent: '*', disallow: '/' } }
  const basePath = siteBasePath()
  return { rules: { userAgent: '*', allow: '/', disallow: [`${basePath}/admin`, `${basePath}/api`] }, sitemap: `${siteOrigin()}${basePath}/sitemap.xml` }
}

import type { MetadataRoute } from 'next'
import { siteOrigin } from '../lib/content/metadata'

export const dynamic = 'force-dynamic'

export default function robots(): MetadataRoute.Robots {
  if (process.env.CONTENT_SOURCE === 'fixture') return { rules: { userAgent: '*', disallow: '/' } }
  return { rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/api'] }, sitemap: `${siteOrigin()}/sitemap.xml` }
}

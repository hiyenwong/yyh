import type { MetadataRoute } from 'next'
import { getArchive } from '../lib/content/archive'
import { siteBasePath, siteOrigin } from '../lib/content/metadata'
import { entryHref } from '../lib/content/types'
import { publicLocales } from '../i18n/public-locales'

export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (process.env.CONTENT_SOURCE === 'fixture') return []
  const origin = siteOrigin()
  const basePath = siteBasePath()
  const langMaps = await Promise.all(publicLocales.map(async (locale) => {
    const archive = await getArchive(locale)
    const sections = ['', '/works', '/timeline', '/about'].map((path) => `${basePath}/${locale}${path}`)
    const details = archive.entries.filter((entry) => entry.type !== 'biography').map((entry) => `${basePath}${entryHref(locale, entry)}`)
    return [...sections, ...details].map((path) => ({ url: origin + path }))
  }))
  return langMaps.flat()
}

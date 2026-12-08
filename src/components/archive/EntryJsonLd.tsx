import { headers } from 'next/headers'
import type { ArchiveEntry } from '../../lib/content/types'
import { siteOrigin } from '../../lib/content/metadata'

export async function EntryJsonLd({ entry }: { entry: ArchiveEntry }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined
  const schema = { artwork: 'VisualArtwork', exhibition: 'Event', article: 'Article', publication: 'Book', biography: 'Person' }
  const date = entry.date || undefined
  const value = {
    '@context': 'https://schema.org',
    '@type': schema[entry.type],
    name: entry.title,
    description: entry.summary,
    image: entry.images.map((image) => new URL(image.url, siteOrigin()).href),
    startDate: entry.type === 'exhibition' ? date : undefined,
    datePublished: entry.type === 'article' || entry.type === 'publication' ? date : undefined,
    dateCreated: entry.type === 'artwork' ? date : undefined,
    author: entry.author ? { '@type': 'Person', name: entry.author } : undefined,
  }
  return <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(value).replace(/</g, '\\u003c') }} />
}

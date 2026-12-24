import { notFound } from 'next/navigation'
import { assertLocale } from '../../../../i18n/locale'
import { notFoundMetadata } from '../../../../lib/content/metadata'

// Unknown paths under a locale use the site's own 404 page instead of the framework default.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  return notFoundMetadata(assertLocale((await params).locale))
}

export default async function Unmatched({ params }: { params: Promise<{ locale: string }> }) {
  assertLocale((await params).locale)
  notFound()
}

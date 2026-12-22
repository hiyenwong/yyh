import { assertLocale } from '../../../i18n/locale'
import { getArchive } from '../../../lib/content/archive'
import { pageMetadata, typeLabel } from '../../../lib/content/metadata'
import { HomeView } from './HomeView'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return pageMetadata(locale, '', typeLabel(locale, 'Yu Youhan', '余友涵'))
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return <HomeView archive={await getArchive(locale)} locale={locale} />
}

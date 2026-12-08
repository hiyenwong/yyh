import { assertLocale } from '../../../i18n/locale'

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const locale = assertLocale((await params).locale)
  return <h1>{locale === 'zh' ? '余友涵' : 'Yu Youhan'}</h1>
}

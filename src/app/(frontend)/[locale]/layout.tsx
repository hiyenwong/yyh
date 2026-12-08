import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { assertLocale } from '../../../i18n/locale'
import { SiteHeader } from '../../../components/shell/SiteHeader'
import './site.css'

export default async function LocaleLayout({ children, params }: {
  children: ReactNode
  params: Promise<{ locale: string }>
}) {
  const locale = assertLocale((await params).locale)
  const chinese = locale === 'zh'
  return (
    <html lang={chinese ? 'zh-Hans' : 'en'}>
      <body>
        <div className="archive">
          <a className="skip-link" href="#content">{chinese ? '跳到内容' : 'Skip to content'}</a>
          <Suspense><SiteHeader locale={locale} /></Suspense>
          <main id="content" tabIndex={-1}>{children}</main>
          <footer className="site-footer">
            <Link href={`/${locale}`}>{chinese ? '余友涵档案' : 'Yu Youhan Archive'}</Link>
            <Link href={`/${locale}/about`}>{chinese ? '艺术家简介' : 'About the artist'}</Link>
          </footer>
        </div>
      </body>
    </html>
  )
}

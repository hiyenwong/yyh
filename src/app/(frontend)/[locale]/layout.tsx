import type { ReactNode } from 'react'
import { assertLocale } from '../../../i18n/locale'
import { publicLocales } from '../../../i18n/public-locales'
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
          <SiteHeader locale={locale} languageSwitch={publicLocales.length > 1} />
          <main id="content" tabIndex={-1}>{children}</main>
        </div>
      </body>
    </html>
  )
}

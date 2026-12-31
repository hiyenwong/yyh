import type { ReactNode } from 'react'
import { publicLocales } from '../../../i18n/public-locales'
import { SiteFooter } from '../../../components/shell/SiteFooter'
import { SiteHeader } from '../../../components/shell/SiteHeader'
import './site.css'

export default async function LocaleLayout({ children, params }: {
  children: ReactNode
  params: Promise<{ locale: string }>
}) {
  // Draft content keeps its requested language; public navigation follows the released languages.
  const requestedLocale = (await params).locale
  const locale = requestedLocale === 'zh' && publicLocales.includes('zh') ? 'zh' : 'en'
  const chinese = locale === 'zh'
  return (
    <html lang={chinese ? 'zh-Hans' : 'en'}>
      <body>
        <div className="archive">
          <a className="skip-link" href="#content">{chinese ? '跳到内容' : 'Skip to content'}</a>
          <SiteHeader locale={locale} languageSwitch={publicLocales.length > 1} />
          <main id="content" tabIndex={-1}>{children}</main>
          <SiteFooter />
        </div>
      </body>
    </html>
  )
}

import type { ReactNode } from 'react'
import { headers } from 'next/headers'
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
  // The proxy carries the request location for the header's Suspense fallback, which renders in the
  // served HTML before hydration, when the client hooks cannot run on the server.
  const requestHeaders = await headers()
  const fallbackPathname = requestHeaders.get('x-yyh-pathname') ?? ''
  const fallbackQuery = requestHeaders.get('x-yyh-search') ?? ''
  return (
    <html lang={chinese ? 'zh-Hans' : 'en'}>
      <body>
        <div className="archive">
          <a className="skip-link" href="#content">{chinese ? '跳到内容' : 'Skip to content'}</a>
          <SiteHeader locale={locale} languageSwitch={publicLocales.length > 1} fallbackPathname={fallbackPathname} fallbackQuery={fallbackQuery} />
          <main id="content" tabIndex={-1}>{children}</main>
          <SiteFooter />
        </div>
      </body>
    </html>
  )
}

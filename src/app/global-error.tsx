'use client'

import { useEffect } from 'react'
import { SiteFooter } from '../components/shell/SiteFooter'
import { errorCss } from '../components/shell/error-css'
import { errorCopy, siteName } from '../i18n/error-copy'

const basePath = process.env.SITE_BASE_PATH ?? ''
// Next.config inlines the public languages at build time; this page cannot read the server's environment.
const shown = (process.env.SITE_PUBLIC_LOCALES ?? 'en').split(',').filter((value): value is 'en' | 'zh' => value === 'en' || value === 'zh')

// The last resort: the locale layout itself failed, so this page brings its own document and shows the public languages.
// Next sends only a blank shell for this case, so it appears after hydration; an unreadable catalogue is answered earlier by the proxy.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => { console.error(error) }, [error])
  return (
    <html lang="en">
      <body>
        <style>{errorCss}</style>
        <title>{`${shown.map((locale) => errorCopy[locale].title).join(' / ')} | ${siteName[shown[0]]}`}</title>
        <main>
          <a className="wordmark" href={`${basePath}/en`}>{siteName.en.toUpperCase()}</a>
          {shown.map((locale) => (
            <section key={locale} lang={locale === 'zh' ? 'zh-Hans' : 'en'} aria-labelledby={`error-heading-${locale}`}>
              <h1 id={`error-heading-${locale}`}>{errorCopy[locale].title}</h1>
              <p>{errorCopy[locale].body}</p>
              <div className="actions">
                <button type="button" onClick={() => retry()}>{errorCopy[locale].retry}</button>
                <a href={`${basePath}/${locale}`}>{errorCopy[locale].home}</a>
              </div>
            </section>
          ))}
          {error.digest && <p className="reference">{shown.map((locale) => errorCopy[locale].reference).join(' / ')}: {error.digest}</p>}
        </main>
        <SiteFooter basePath={basePath} />
      </body>
    </html>
  )
}

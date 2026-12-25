'use client'

import { useEffect } from 'react'
import { errorCopy, siteName } from '../i18n/error-copy'

const basePath = process.env.SITE_BASE_PATH ?? ''

const css = `
*{box-sizing:border-box}
body{margin:0;background:#ddddd5;color:#111;font:16px/1.5 Inter,Arial,"PingFang SC",sans-serif}
main{max-width:42rem;margin-inline:auto;padding:clamp(1rem,3.125vw,4rem)}
.wordmark{display:inline-block;font-size:clamp(1.6rem,3.9vw,5rem);font-weight:750;letter-spacing:-.025em;line-height:.98;text-decoration:none;color:inherit}
section{padding-block:clamp(2rem,8vw,6rem)}
h1{margin:0 0 1rem;font-size:clamp(2rem,5vw,4rem);font-weight:750;letter-spacing:-.025em;line-height:1.05;overflow-wrap:anywhere}
p{margin:0 0 1.5rem;max-width:36rem;overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:.75rem 1.5rem;align-items:center}
button{font:inherit;color:#111;background:transparent;border:1px solid #111;padding:.5rem 1.25rem;cursor:pointer}
button:hover{background:#111;color:#ddddd5}
a{color:inherit}
:focus-visible{outline:2px solid #174f99;outline-offset:4px}
.reference{margin-top:2rem;color:#54544e;font-size:.875rem}
`

// The last resort: the locale layout itself failed, so this page brings its own document and shows both languages.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => { console.error(error) }, [error])
  return (
    <html lang="en">
      <body>
        <style>{css}</style>
        <title>{`${errorCopy.en.title} / ${errorCopy.zh.title} | ${siteName.en}`}</title>
        <main>
          <a className="wordmark" href={`${basePath}/en`}>{siteName.en.toUpperCase()}</a>
          {(['en', 'zh'] as const).map((locale) => (
            <section key={locale} lang={locale === 'zh' ? 'zh-Hans' : 'en'} aria-labelledby={`error-heading-${locale}`}>
              <h1 id={`error-heading-${locale}`}>{errorCopy[locale].title}</h1>
              <p>{errorCopy[locale].body}</p>
              <div className="actions">
                <button type="button" onClick={() => retry()}>{errorCopy[locale].retry}</button>
                <a href={`${basePath}/${locale}`}>{errorCopy[locale].home}</a>
              </div>
            </section>
          ))}
          {error.digest && <p className="reference">Ref / 参考编号: {error.digest}</p>}
        </main>
      </body>
    </html>
  )
}

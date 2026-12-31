import { errorCss } from '../../components/shell/error-css'
import { errorCopy, rateLimitCopy, siteName } from '../../i18n/error-copy'
import type { Locale } from '../../i18n/locale'
import { publicLocales } from '../../i18n/public-locales'
import { renderSiteFooterHtml } from '../site-footer'

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => entities[character])
const htmlLang = (locale: Locale) => locale === 'zh' ? 'zh-Hans' : 'en'

interface ErrorDocument {
  locale: Locale
  /** Site base path ('' or '/yyh'). */
  basePath: string
  /** Where "try again" goes: the page that failed. Must start with '/'. */
  retryPath: string
  /** Which page: the 500 page (default, shows a reference) or the 429 search limit page (no reference). */
  kind?: 'error' | 'rate-limit'
  /** Reference printed on the 500 page only. */
  reference?: string
  /** The languages to print; the public ones unless a test says otherwise. */
  languages?: readonly Locale[]
}

/**
 * A complete 500 (or 429 search limit) page as plain HTML, so it reads the same without JavaScript.
 * The requested language comes first, the other follows; both carry their own lang.
 */
export function renderErrorDocument({ locale, basePath, retryPath, kind = 'error', reference = '', languages = publicLocales }: ErrorDocument): string {
  // Only public languages are shown. A request under a hidden language (a draft preview) gets the first public one.
  const shown = languages
  const primary = shown.includes(locale) ? locale : shown[0]
  const order = [primary, ...shown.filter((other) => other !== primary)]
  const texts = kind === 'rate-limit' ? rateLimitCopy : errorCopy
  const sections = order.map((language) => {
    const copy = texts[language]
    return `<section lang="${htmlLang(language)}" aria-labelledby="error-heading-${language}">
<h1 id="error-heading-${language}">${escapeHtml(copy.title)}</h1>
<p>${escapeHtml(copy.body)}</p>
<div class="actions"><a class="button" href="${escapeHtml(basePath + retryPath)}">${escapeHtml(copy.retry)}</a><a href="${escapeHtml(`${basePath}/${language}`)}">${escapeHtml(copy.home)}</a></div>
</section>`
  })
  return `<!DOCTYPE html>
<html lang="${htmlLang(primary)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(`${texts[primary].title} | ${siteName[primary]}`)}</title>
<style>${errorCss}</style>
</head>
<body>
<main>
<a class="wordmark" href="${escapeHtml(`${basePath}/${primary}`)}">${escapeHtml(primary === 'zh' ? siteName.zh : siteName.en.toUpperCase())}</a>
${sections.join('\n')}
${kind === 'error' ? `<p class="reference">${order.map((language) => `<span lang="${htmlLang(language)}">${escapeHtml(errorCopy[language].reference)}</span>`).join(' / ')}: ${escapeHtml(reference)}</p>
` : ''}</main>
${renderSiteFooterHtml(basePath)}
</body>
</html>
`
}

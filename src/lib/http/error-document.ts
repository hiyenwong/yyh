import { errorCss } from '../../components/shell/error-css'
import { errorCopy, siteName } from '../../i18n/error-copy'
import { locales, type Locale } from '../../i18n/locale'

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => entities[character])
const htmlLang = (locale: Locale) => locale === 'zh' ? 'zh-Hans' : 'en'

interface ErrorDocument {
  locale: Locale
  /** Site base path ('' or '/yyh'). */
  basePath: string
  /** Where "try again" goes: the page that failed. Must start with '/'. */
  retryPath: string
  reference: string
}

/**
 * A complete 500 page as plain HTML, so it reads the same without JavaScript.
 * The requested language comes first, the other follows; both carry their own lang.
 */
export function renderErrorDocument({ locale, basePath, retryPath, reference }: ErrorDocument): string {
  const order = [locale, ...locales.filter((other) => other !== locale)]
  const sections = order.map((language) => {
    const copy = errorCopy[language]
    return `<section lang="${htmlLang(language)}" aria-labelledby="error-heading-${language}">
<h1 id="error-heading-${language}">${escapeHtml(copy.title)}</h1>
<p>${escapeHtml(copy.body)}</p>
<div class="actions"><a class="button" href="${escapeHtml(basePath + retryPath)}">${escapeHtml(copy.retry)}</a><a href="${escapeHtml(`${basePath}/${language}`)}">${escapeHtml(copy.home)}</a></div>
</section>`
  })
  return `<!DOCTYPE html>
<html lang="${htmlLang(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(`${errorCopy[locale].title} | ${siteName[locale]}`)}</title>
<style>${errorCss}</style>
</head>
<body>
<main>
<a class="wordmark" href="${escapeHtml(`${basePath}/${locale}`)}">${escapeHtml(locale === 'zh' ? siteName.zh : siteName.en.toUpperCase())}</a>
${sections.join('\n')}
<p class="reference">${order.map((language) => `<span lang="${htmlLang(language)}">${escapeHtml(errorCopy[language].reference)}</span>`).join(' / ')}: ${escapeHtml(reference)}</p>
</main>
</body>
</html>
`
}

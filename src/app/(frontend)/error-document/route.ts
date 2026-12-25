import { siteBasePath } from '../../../lib/content/metadata'
import { renderErrorDocument } from '../../../lib/http/error-document'

// The proxy rewrites a page request here when the archive cannot be read, so the first response is a readable 500.
export function GET(request: Request): Response {
  const { searchParams } = new URL(request.url)
  const locale = searchParams.get('locale') === 'zh' ? 'zh' : 'en'
  const path = searchParams.get('path') ?? ''
  // Only same-site paths under a locale may be the retry target.
  const retryPath = /^\/(en|zh)(\/[^/\\][^\s]*)?$/.test(path) ? path : `/${locale}`
  const reference = (searchParams.get('ref') ?? '').replace(/[^a-f0-9]/gi, '').slice(0, 16) || '-'
  return new Response(renderErrorDocument({ locale, basePath: siteBasePath(), retryPath, reference }), {
    status: 500,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-cache, no-store', 'x-robots-tag': 'noindex',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" },
  })
}

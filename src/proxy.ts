import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { NextResponse, type NextRequest } from 'next/server'
import { MinuteBudget, publicCsp } from './lib/http/traffic'
import { isPublicLocale } from './i18n/public-locales'
import { siteBasePath } from './lib/content/metadata'
import { renderErrorDocument } from './lib/http/error-document'
import { READINESS_HEADER, createReadinessGuard, readinessToken } from './lib/http/readiness'

const apiBudget = new MinuteBudget(120)
const searchBudget = new MinuteBudget(30)
// A healthy catalogue is re-checked every 5 seconds, a failed one every 2, so recovery shows quickly.
const readiness = createReadinessGuard({ okMs: 5_000, failMs: 2_000 })
// A hung probe holds every page view up to this long. Shorter means fewer visitors waiting during an outage; the cost is that a
// cold start slower than this may show the 500 page once. The probe request keeps running on the server, so the next check passes.
const PROBE_TIMEOUT_MS = 3_000

// Headers of the self-contained 500 and 429 documents.
const documentHeaders = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-cache, no-store', 'X-Robots-Tag': 'noindex',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}

// The language pages and the API, where the proxy does more than filter headers, spelled as Next matches a route:
// percent-encoding is read through, and the data forms of a path (.rsc, .json, segments) count as that path.
const SERVED = /^(?:\/_next\/data\/[^/]+)?\/(?:en|zh|api)(?:$|\/|[?#]$|(?:\.rsc|\.json)[\/?#]?$|\.segments\/)/

function isServed(path: string): boolean {
  try {
    return SERVED.test(path) || SERVED.test(decodeURIComponent(path))
  } catch {
    return false // A malformed escape leaves only the spelling already tested.
  }
}

async function probeCatalogue(basePath: string): Promise<void> {
  const origin = process.env.__NEXT_PRIVATE_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`
  const response = await fetch(`${origin}${basePath}/api/ready`, {
    headers: { [READINESS_HEADER]: readinessToken() }, cache: 'no-store', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`readiness probe answered ${response.status}`)
}

export async function proxy(request: NextRequest) {
  const production = process.env.APP_ENV === 'production'
  const enforceLimits = production || (process.env.APP_ENV === 'test' && process.env.TEST_RATE_LIMIT === 'true')
  const { pathname } = request.nextUrl
  const basePath = request.nextUrl.basePath || siteBasePath()
  // The public header renders inside a Suspense boundary whose fallback cannot read the URL through
  // client hooks, so the request carries the locale-page location for the server-rendered fallback
  // (language switch and current-page markers) to use before hydration.
  const requestHeaders = new Headers(request.headers)
  // x-yyh-* is written here and nowhere else, so whatever a client sends under that prefix is forged. Every
  // pass-through below must forward these headers, not the incoming ones.
  for (const name of [...requestHeaders.keys()]) if (name.startsWith('x-yyh-')) requestHeaders.delete(name)
  const forward = () => NextResponse.next({ request: { headers: requestHeaders } })
  const withoutBasePath = basePath && pathname.startsWith(basePath) ? pathname.slice(basePath.length) : pathname
  if (!isServed(withoutBasePath)) return forward()
  if (/^\/(en|zh)(\/|$)/.test(withoutBasePath)) {
    requestHeaders.set('x-yyh-pathname', withoutBasePath)
    requestHeaders.set('x-yyh-search', request.nextUrl.searchParams.toString())
  }
  if (!enforceLimits) return forward()

  const isApi = pathname === '/api' || pathname.startsWith('/api/')
  const isSearchApi = /^\/api\/search\/?$/.test(pathname)
  // A search page counts only when it carries a search term; opening it blank, or prefetching a link to it, costs nothing.
  // Prefetch headers are never trusted (anyone can forge them), so every request with a term counts.
  const isSearchPage = /^\/(en|zh)\/search\/?$/.test(pathname) && request.nextUrl.searchParams.getAll('q').some((term) => term !== '')
  const isSearch = isSearchApi || isSearchPage
  const forwarded = process.env.TRUST_REVERSE_PROXY === 'true' ? request.headers.get('x-real-ip') : null
  const ownProbe = pathname === '/api/ready' && request.headers.get(READINESS_HEADER) === readinessToken()
  const client = forwarded && isIP(forwarded) ? forwarded : 'direct'
  if ((isApi && !ownProbe && !apiBudget.consume(client)) || (isSearch && !searchBudget.consume(client))) {
    const retryAfter = String(60 - Math.floor(Date.now() / 1000) % 60)
    if (isApi) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': retryAfter } })
    const html = renderErrorDocument({
      locale: pathname.startsWith('/zh') && isPublicLocale('zh') ? 'zh' : 'en', basePath,
      retryPath: pathname + request.nextUrl.search, kind: 'rate-limit',
    })
    return new NextResponse(request.method === 'HEAD' ? null : html, { status: 429, headers: { ...documentHeaders, 'Retry-After': retryAfter } })
  }

  if (!production || isApi) return forward()

  // Pages cannot answer with their own markup once rendering has failed (Next sends a blank shell that only
  // JavaScript fills in), so an unreadable catalogue is answered here with a complete 500 document.
  if ((request.method === 'GET' || request.method === 'HEAD') && /^\/(en|zh)(\/|$)/.test(pathname)) {
    const status = await readiness.check(() => probeCatalogue(basePath))
    if (!status.ok) {
      // Answered here rather than rewritten to another route: nothing from the request but the path is used, the
      // reference is the one the server logged, and no internal rewrite header reaches the visitor.
      const html = renderErrorDocument({
        locale: pathname.startsWith('/zh') && isPublicLocale('zh') ? 'zh' : 'en', basePath,
        retryPath: pathname + request.nextUrl.search, reference: status.reference,
      })
      return new NextResponse(request.method === 'HEAD' ? null : html, { status: 500, headers: documentHeaders })
    }
  }

  const nonce = randomBytes(16).toString('base64')
  // The admin shows the home page draft in a frame. No other page may be framed.
  const csp = publicCsp(nonce, /^\/(en|zh)\/preview\/home\/?$/.test(pathname) ? "'self'" : "'none'")
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  // Every path under the base path, static ones included: a missing file under /_next/static also renders the
  // locale layout. Outside the base path Next answers with its own static 404, which reads no request headers.
  matcher: '/:path*',
}

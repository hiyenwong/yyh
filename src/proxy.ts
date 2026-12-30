import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { NextResponse, type NextRequest } from 'next/server'
import { MinuteBudget, publicCsp } from './lib/http/traffic'
import { isPublicLocale } from './i18n/public-locales'
import { renderErrorDocument } from './lib/http/error-document'
import { READINESS_HEADER, createReadinessGuard, readinessToken } from './lib/http/readiness'

const apiBudget = new MinuteBudget(120)
const searchBudget = new MinuteBudget(30)
// A healthy catalogue is re-checked every 5 seconds, a failed one every 2, so recovery shows quickly.
const readiness = createReadinessGuard({ okMs: 5_000, failMs: 2_000 })
// A hung probe holds every page view up to this long. Shorter means fewer visitors waiting during an outage; the cost is that a
// cold start slower than this may show the 500 page once. The probe request keeps running on the server, so the next check passes.
const PROBE_TIMEOUT_MS = 3_000

async function probeCatalogue(basePath: string): Promise<void> {
  const origin = process.env.__NEXT_PRIVATE_ORIGIN ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`
  const response = await fetch(`${origin}${basePath}/api/ready`, {
    headers: { [READINESS_HEADER]: readinessToken() }, cache: 'no-store', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`readiness probe answered ${response.status}`)
}

export async function proxy(request: NextRequest) {
  if (process.env.APP_ENV !== 'production') return NextResponse.next()

  const { pathname } = request.nextUrl
  const isApi = pathname === '/api' || pathname.startsWith('/api/')
  const isSearch = /^\/(api|en|zh)\/search\/?$/.test(pathname)
  const forwarded = process.env.TRUST_REVERSE_PROXY === 'true' ? request.headers.get('x-real-ip') : null
  const ownProbe = pathname === '/api/ready' && request.headers.get(READINESS_HEADER) === readinessToken()
  const client = forwarded && isIP(forwarded) ? forwarded : 'direct'
  if ((isApi && !ownProbe && !apiBudget.consume(client)) || (isSearch && !searchBudget.consume(client))) {
    const seconds = 60 - Math.floor(Date.now() / 1000) % 60
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(seconds) } })
  }

  if (isApi) return NextResponse.next()

  // Pages cannot answer with their own markup once rendering has failed (Next sends a blank shell that only
  // JavaScript fills in), so an unreadable catalogue is answered here with a complete 500 document.
  if ((request.method === 'GET' || request.method === 'HEAD') && /^\/(en|zh)(\/|$)/.test(pathname)) {
    const status = await readiness.check(() => probeCatalogue(request.nextUrl.basePath))
    if (!status.ok) {
      // Answered here rather than rewritten to another route: nothing from the request but the path is used, the
      // reference is the one the server logged, and no internal rewrite header reaches the visitor.
      const html = renderErrorDocument({
        locale: pathname.startsWith('/zh') && isPublicLocale('zh') ? 'zh' : 'en', basePath: request.nextUrl.basePath,
        retryPath: pathname + request.nextUrl.search, reference: status.reference,
      })
      return new NextResponse(request.method === 'HEAD' ? null : html, { status: 500, headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-cache, no-store', 'X-Robots-Tag': 'noindex',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      } })
    }
  }

  const nonce = randomBytes(16).toString('base64')
  // The admin shows the home page draft in a frame. No other page may be framed.
  const csp = publicCsp(nonce, /^\/(en|zh)\/preview\/home\/?$/.test(pathname) ? "'self'" : "'none'")
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('Content-Security-Policy', csp)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  matcher: ['/en/:path*', '/zh/:path*', '/api/:path*'],
}

import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { NextResponse, type NextRequest } from 'next/server'
import { MinuteBudget, publicCsp } from './lib/http/traffic'

const apiBudget = new MinuteBudget(120)
const searchBudget = new MinuteBudget(30)

export function proxy(request: NextRequest) {
  if (process.env.APP_ENV !== 'production') return NextResponse.next()

  const { pathname } = request.nextUrl
  const isApi = pathname === '/api' || pathname.startsWith('/api/')
  const isSearch = /^\/(api|en|zh)\/search\/?$/.test(pathname)
  const forwarded = process.env.TRUST_REVERSE_PROXY === 'true' ? request.headers.get('x-real-ip') : null
  const client = forwarded && isIP(forwarded) ? forwarded : 'direct'
  if ((isApi && !apiBudget.consume(client)) || (isSearch && !searchBudget.consume(client))) {
    const seconds = 60 - Math.floor(Date.now() / 1000) % 60
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(seconds) } })
  }

  if (isApi || request.headers.get('rsc') === '1') return NextResponse.next()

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

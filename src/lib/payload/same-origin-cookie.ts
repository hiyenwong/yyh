import { extractJWT, JWTAuthentication, parseCookies, type AuthStrategy } from 'payload'

export const sameOriginCookieStrategy: AuthStrategy = {
  name: 'same-origin-cookie',
  authenticate: async ({ headers, payload, req }) => {
    if (extractJWT({ headers, payload, req })) return { user: null }

    const method = req?.method ?? 'GET'
    if (method !== 'GET' && method !== 'HEAD') return { user: null }
    if (headers.get('Origin') || headers.get('Sec-Fetch-Site')) return { user: null }

    const host = headers.get('Host')
    if (!host || new URL(payload.config.serverURL).host !== host) return { user: null }

    const token = parseCookies(headers).get(`${payload.config.cookiePrefix}-token`)
    if (!token) return { user: null }

    const forwarded = new Headers(headers)
    forwarded.set('Authorization', `JWT ${token}`)
    forwarded.set('DisableAutologin', 'true')
    return JWTAuthentication({ headers: forwarded, payload, req, strategyName: 'same-origin-cookie' })
  },
}

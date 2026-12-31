import { extractJWT, parseCookies, type AuthStrategy, type Payload, type PayloadRequest, type TypedUser } from 'payload'
import { verifyMfaToken } from './token'
import { sessionEpochOf, type MfaUser } from './users'

// The only authentication strategy. A request is authenticated when it presents a valid
// `session`-purpose token (session cookie or Authorization JWT/Bearer header, or the
// same-origin safe GET/HEAD cookie fallback when a proxy/RSC request strips Fetch Metadata)
// that matches the user's current session epoch and belongs to a user with TOTP enabled.
//
// Hard server-side enforcement: users who have not completed TOTP enrollment hold no
// usable session at all, so every /admin API denies them regardless of any client UI.

function extractSameOriginSafeCookie(headers: Headers, payload: Payload, req?: Partial<PayloadRequest>): string | null {
  const method = req?.method ?? 'GET'
  if (method !== 'GET' && method !== 'HEAD') return null
  if (headers.get('Origin') || headers.get('Sec-Fetch-Site')) return null

  const host = headers.get('Host')
  if (!host) return null
  try {
    if (new URL(payload.config.serverURL).host !== host) return null
  } catch {
    return null
  }

  return parseCookies(headers).get(`${payload.config.cookiePrefix}-token`) ?? null
}

function stripSecretFields(user: MfaUser): Omit<MfaUser, 'hash' | 'salt' | 'totpSecret' | 'totpPendingSecret' | 'totpLastStep' | 'recoveryCodes' | 'sessionEpoch'> {
  const sanitized = { ...user }
  delete sanitized.hash
  delete sanitized.salt
  delete sanitized.totpSecret
  delete sanitized.totpPendingSecret
  delete sanitized.totpLastStep
  delete sanitized.recoveryCodes
  delete sanitized.sessionEpoch
  return sanitized
}

export const mfaSessionStrategy: AuthStrategy = {
  name: 'yyh-mfa-session',
  authenticate: async ({ headers, payload, req }) => {
    const rawToken = extractJWT({ headers, payload, req }) ?? extractSameOriginSafeCookie(headers, payload, req)
    if (!rawToken) return { user: null }

    const claims = verifyMfaToken(rawToken, 'session')
    if (!claims) return { user: null }

    const userSlug = payload.config.admin.user
    const collection = payload.collections[userSlug as keyof typeof payload.collections]
    if (!collection?.config.auth) return { user: null }

    let user: MfaUser
    try {
      user = (await payload.findByID({
        id: claims.u,
        collection: userSlug as 'users',
        depth: collection.config.auth.depth,
        fallbackLocale: req?.fallbackLocale,
        locale: req?.locale,
        overrideAccess: true,
        showHiddenFields: true,
        req,
      })) as MfaUser
    } catch {
      return { user: null }
    }

    if (!user || sessionEpochOf(user) !== (claims.e ?? 0)) return { user: null }
    if (!user.totpEnabled) return { user: null }

    return {
      user: {
        ...stripSecretFields(user),
        collection: payload.config.admin.user,
        _strategy: 'yyh-mfa-session',
      } as unknown as TypedUser,
    }
  },
}

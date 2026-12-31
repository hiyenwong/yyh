// Single source of truth for HIY-9 admin page/API paths, global slugs, and basePath prefixing.
// Safe for both server code and client components (reads process.env.SITE_BASE_PATH directly
// so Next.js can inline it in client bundles, falling back to BASE_PATH / SITE_URL pathname).

export const EMAIL_SETTINGS_GLOBAL_SLUG = 'emailSettings' as const

function normalizeBasePath(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed || trimmed === '/') return ''
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

export function resolveBasePath(env?: Readonly<Record<string, string | undefined>>): string {
  const siteBasePath = env ? env.SITE_BASE_PATH : process.env.SITE_BASE_PATH
  if (siteBasePath !== undefined) return normalizeBasePath(siteBasePath)
  const basePath = env ? env.BASE_PATH : process.env.BASE_PATH
  if (basePath !== undefined) return normalizeBasePath(basePath)
  const siteUrl = env ? env.SITE_URL : process.env.SITE_URL
  if (siteUrl) {
    try {
      return normalizeBasePath(new URL(siteUrl).pathname)
    } catch {
      return ''
    }
  }
  return ''
}

export function withBasePath(path: string, basePath = resolveBasePath()): string {
  const normalizedPrefix = normalizeBasePath(basePath)
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!normalizedPrefix) return normalizedPath
  if (normalizedPath === normalizedPrefix || normalizedPath.startsWith(`${normalizedPrefix}/`)) {
    return normalizedPath
  }
  return `${normalizedPrefix}${normalizedPath}`
}

export interface AdminRoutes {
  admin: string
  login: string
  forgot: string
  mfaSetup: string
  emailSettings: string
  api: {
    mfaLogin: string
    mfaVerify: string
    mfaEnrollBegin: string
    mfaEnrollVerify: string
    mfaStatus: string
    mfaLogout: string
    mfaReset: string
    mfaPasswordReset: string
    emailSettings: string
    emailSettingsSave: string
    emailSettingsTest: string
  }
}

export function adminRoutes(basePath = resolveBasePath()): AdminRoutes {
  const route = (path: string) => withBasePath(path, basePath)
  const emailBase = `/api/globals/${EMAIL_SETTINGS_GLOBAL_SLUG}`
  return {
    admin: route('/admin'),
    login: route('/admin/login'),
    forgot: route('/admin/forgot'),
    mfaSetup: route('/admin/mfa-setup'),
    emailSettings: route('/admin/email-settings'),
    api: {
      mfaLogin: route('/api/users/mfa/login'),
      mfaVerify: route('/api/users/mfa/verify'),
      mfaEnrollBegin: route('/api/users/mfa/enroll-begin'),
      mfaEnrollVerify: route('/api/users/mfa/enroll-verify'),
      mfaStatus: route('/api/users/mfa/status'),
      mfaLogout: route('/api/users/mfa/logout'),
      mfaReset: route('/api/users/mfa/reset'),
      mfaPasswordReset: route('/api/users/mfa/password-reset'),
      emailSettings: route(emailBase),
      emailSettingsSave: route(`${emailBase}/save`),
      emailSettingsTest: route(`${emailBase}/test`),
    },
  }
}

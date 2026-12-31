import Link from 'next/link'
import { DefaultTemplate } from '@payloadcms/next/templates'
import type { AdminViewServerProps } from 'payload'
import { MfaAuthShell } from '../mfa/MfaAuthShell'
import { EmailSettings } from './EmailSettings'
import mfaStyles from '../mfa/mfa.module.css'

// Server wrapper for /admin/email-settings: renders inside Payload's authentic DefaultTemplate
// (nav, header, language switcher) when authenticated, or an auth prompt when signed out.
export function EmailSettingsView({ initPageResult, params, searchParams }: AdminViewServerProps) {
  const { req, locale, permissions, visibleEntities } = initPageResult
  const user = req.user
  const isZh = req.i18n.language === 'zh'

  if (!user) {
    return (
      <MfaAuthShell>
        <h1 className={mfaStyles.heading}>{isZh ? '邮件设置' : 'Email settings'}</h1>
        <div className={mfaStyles.bannerError} role="alert">
          <span>{isZh ? '请先登录管理员账号后访问邮件设置。' : 'Please sign in as an administrator to access email settings.'}</span>
        </div>
        <Link className={mfaStyles.primary} href="/admin/login">
          {isZh ? '返回登录' : 'Back to login'}
        </Link>
      </MfaAuthShell>
    )
  }

  return (
    <DefaultTemplate
      i18n={req.i18n}
      locale={locale}
      params={params}
      payload={req.payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={user}
      visibleEntities={visibleEntities}
    >
      <EmailSettings
        isAdmin={user.role === 'admin'}
        userEmail={typeof user.email === 'string' ? user.email : ''}
        userRole={typeof user.role === 'string' ? user.role : 'editor'}
      />
    </DefaultTemplate>
  )
}

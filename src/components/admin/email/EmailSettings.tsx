'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useTranslation } from '@payloadcms/ui'
import { adminRoutes, EMAIL_SETTINGS_GLOBAL_SLUG } from '../../../lib/http/admin-routes'
import styles from './email-settings.module.css'

interface SettingsView {
  enabled: boolean
  provider: 'resend' | 'custom'
  host: string
  port: number
  security: 'tls' | 'starttls' | 'none'
  username: string
  fromAddress: string
  fromName: string
  passwordConfigured: boolean
}

export interface EmailSettingsProps {
  isAdmin?: boolean
  userEmail?: string
  userRole?: string
}

const empty: SettingsView = {
  enabled: false,
  provider: 'resend',
  host: 'smtp.resend.com',
  port: 465,
  security: 'tls',
  username: 'resend',
  fromAddress: '',
  fromName: '',
  passwordConfigured: false,
}

const copy = {
  en: {
    title: 'Email settings',
    subtitle: `Administrators only (/admin/email-settings · Global slug ${EMAIL_SETTINGS_GLOBAL_SLUG}).`,
    purposeTitle: 'Purpose boundary: future notification emails only',
    purposeBody: 'SMTP relay is strictly for future notification emails. Password recovery never uses email.',
    enabled: 'Enable email sending',
    enabledDesc: 'When enabled, future notification emails will be sent via the SMTP relay below.',
    provider: 'Provider preset',
    resend: 'Resend (SMTP relay, recommended)',
    custom: 'Custom SMTP',
    host: 'SMTP host',
    port: 'Port',
    security: 'Security',
    tls: 'TLS (port 465)',
    starttls: 'STARTTLS (port 587)',
    none: 'None (local/test relays only)',
    username: 'SMTP username',
    password: 'SMTP password / Resend API key',
    passwordKeep: 'Leave blank to keep saved credential',
    passwordConfigured: 'Credential saved (leave blank to keep)',
    passwordNotConfigured: 'Not configured yet',
    fromAddress: 'From address',
    fromName: 'From name (optional)',
    save: 'Save settings',
    saving: 'Saving…',
    saved: 'Email settings saved.',
    dnsTitle: 'Sending domain DNS checklist',
    dnsIntro: 'Outbound-only sending needs no MX record and no dedicated IP.',
    dnsSpf: 'SPF record (follow Resend domain verification)',
    dnsDkim: 'DKIM record (follow Resend domain verification)',
    dnsDmarc: 'DMARC record (protect domain reputation)',
    dnsMx: 'MX record & dedicated IP (not needed for outbound-only)',
    tagRequired: 'Required',
    tagRecommended: 'Recommended',
    tagNotNeeded: 'Not needed',
    testTitle: 'Send test email',
    testIntro: 'Defaults to your signed-in administrator email to avoid bouncing on outbound-only noreply@ addresses without MX records.',
    testTo: 'Test recipient email',
    testButton: 'Send test email',
    testing: 'Sending test email…',
    testOk: (to: string) => `Test email sent to ${to} (HTTP 200).`,
    testFailedTitle: 'Test email failed (502 SEND_FAILED)',
    testFailedHint: 'Check SMTP host, port, credentials, and TLS settings. 5 consecutive failures trigger a 60s cooldown.',
    rateLimited: (seconds: number) => `Too many attempts. Please try again in ${seconds} seconds.`,
    forbiddenTitle: 'Access denied (403)',
    forbiddenBody: (role: string) => `This page is restricted to administrators (admin). Your current role is ${role}; no email settings or credentials are rendered.`,
    backToDashboard: 'Back to dashboard',
    loading: 'Loading email settings…',
    errors: {
      HOST_REQUIRED: 'HOST_REQUIRED: Please enter an SMTP host.',
      PORT_INVALID: 'PORT_INVALID: Port must be an integer between 1 and 65535.',
      FROM_ADDRESS_INVALID: 'FROM_ADDRESS_INVALID: Please enter a valid sender email address.',
      PASSWORD_REQUIRED: 'PASSWORD_REQUIRED: An SMTP password or API key is required when enabling email.',
      TO_ADDRESS_INVALID: 'TO_ADDRESS_INVALID: Please enter a valid test recipient email address.',
      EMAIL_DISABLED: 'EMAIL_DISABLED: Enable and save email settings before sending a test message.',
      EMAIL_NOT_CONFIGURED: 'EMAIL_NOT_CONFIGURED: Save complete SMTP host, port, sender, and credentials first.',
      SAVE_FAILED: 'Could not save email settings. Please verify all fields and try again.',
    },
  },
  zh: {
    title: '邮件设置',
    subtitle: `仅管理员可访问（/admin/email-settings · Global slug ${EMAIL_SETTINGS_GLOBAL_SLUG}）。`,
    purposeTitle: '用途红线：仅用于未来通知类邮件',
    purposeBody: 'SMTP 中继仅用于未来通知类邮件，找回密码绝不使用邮件。',
    enabled: '启用邮件发送',
    enabledDesc: '开启后，系统通知将通过下方配置的 SMTP 中继发出。',
    provider: '服务商预设',
    resend: 'Resend（SMTP 中继，推荐）',
    custom: 'Custom SMTP（自定义）',
    host: 'SMTP 主机',
    port: '端口',
    security: '传输安全',
    tls: 'TLS（465）',
    starttls: 'STARTTLS（587）',
    none: '无（仅本地/测试中继）',
    username: 'SMTP 用户名',
    password: 'SMTP 密码 / Resend API Key',
    passwordKeep: '留空则保留已保存凭据',
    passwordConfigured: '已配置凭据（留空保持不变）',
    passwordNotConfigured: '尚未配置凭据',
    fromAddress: '发件人邮箱（From Address）',
    fromName: '发件人显示名（可选）',
    save: '保存设置',
    saving: '正在保存…',
    saved: '邮件设置已保存。',
    dnsTitle: '发信域名 DNS 要求',
    dnsIntro: '纯发信场景无需 MX 记录，也无需独立 IP。',
    dnsSpf: 'SPF 记录（按 Resend 控制台指引添加）',
    dnsDkim: 'DKIM 记录（按 Resend 控制台指引添加）',
    dnsDmarc: 'DMARC 记录（保护域名信誉）',
    dnsMx: 'MX 记录与独立 IP（纯发信不需要）',
    tagRequired: '必需',
    tagRecommended: '建议',
    tagNotNeeded: '无需',
    testTitle: '发送测试邮件',
    testIntro: '默认发往当前登录管理员邮箱，避免发往无 MX 记录的 noreply@ 地址导致退信。',
    testTo: '测试收件邮箱',
    testButton: '发送测试邮件',
    testing: '正在发送测试邮件…',
    testOk: (to: string) => `测试邮件已发送至 ${to}（HTTP 200）。`,
    testFailedTitle: '测试邮件发送失败（502 SEND_FAILED）',
    testFailedHint: '请核对主机、端口、传输安全或 API Key；连续失败 5 次将触发 60 秒限流。',
    rateLimited: (seconds: number) => `尝试次数过多，请在 ${seconds} 秒后重试。`,
    forbiddenTitle: '无权访问此页面（403）',
    forbiddenBody: (role: string) => `此页面仅管理员（admin）可访问。当前账号角色为 ${role}，未渲染任何邮件设置表单或凭据状态。`,
    backToDashboard: '返回控制面板',
    loading: '正在加载邮件设置…',
    errors: {
      HOST_REQUIRED: 'HOST_REQUIRED：请输入 SMTP 主机地址。',
      PORT_INVALID: 'PORT_INVALID：端口须为 1–65535 之间的整数。',
      FROM_ADDRESS_INVALID: 'FROM_ADDRESS_INVALID：请输入有效的发件人邮箱。',
      PASSWORD_REQUIRED: 'PASSWORD_REQUIRED：首次启用必须填写 SMTP 凭据。',
      TO_ADDRESS_INVALID: 'TO_ADDRESS_INVALID：请输入有效的测试收件邮箱。',
      EMAIL_DISABLED: 'EMAIL_DISABLED：请先启用并保存邮件设置后再测试发信。',
      EMAIL_NOT_CONFIGURED: 'EMAIL_NOT_CONFIGURED：请先保存完整的主机、端口、发件人与凭据。',
      SAVE_FAILED: '保存失败，请检查配置项后重试。',
    },
  },
} as const

export function EmailSettings({ isAdmin = false, userEmail = '', userRole = 'editor' }: EmailSettingsProps) {
  const { i18n } = useTranslation()
  const language = i18n.language === 'zh' ? 'zh' : 'en'
  const t = copy[language]
  const routes = adminRoutes()

  const [loading, setLoading] = useState(isAdmin)
  const [settings, setSettings] = useState<SettingsView>(empty)
  const [password, setPassword] = useState('')
  const [testTo, setTestTo] = useState(userEmail)
  const [saveNotice, setSaveNotice] = useState('')
  const [saveErrorCode, setSaveErrorCode] = useState<string | null>(null)
  const [testNotice, setTestNotice] = useState('')
  const [testError, setTestError] = useState<{ code: string; detail?: string } | null>(null)
  const [lockSeconds, setLockSeconds] = useState(0)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    document.title = language === 'zh' ? '邮件设置 · YYH Archive' : 'Email settings · YYH Archive'
  }, [language])

  useEffect(() => {
    if (!isAdmin) return
    let active = true
    const load = async () => {
      try {
        const response = await fetch(routes.api.emailSettings, { credentials: 'include' })
        if (!active) return
        if (response.status === 200) {
          const data = (await response.json()) as Partial<SettingsView>
          setSettings({
            ...empty,
            ...data,
            host: data.host || empty.host,
            port: typeof data.port === 'number' && data.port > 0 ? data.port : empty.port,
            username: data.username || (data.provider === 'custom' ? '' : empty.username),
          })
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [isAdmin, routes.api.emailSettings])

  useEffect(() => {
    if (lockSeconds <= 0) return
    const timer = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [lockSeconds])

  // Board 13: strict 403 view for non-admins with zero form fields rendered.
  if (!isAdmin) {
    return (
      <div className={styles.page}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>{t.title}</h1>
          <p className={styles.subtitle}>{userEmail} · {userRole}</p>
        </div>
        <section className={styles.forbiddenCard} role="alert" data-testid="email-settings-forbidden">
          <h2 className={styles.forbiddenTitle}>{t.forbiddenTitle}</h2>
          <p className={styles.forbiddenText}>{t.forbiddenBody(userRole)}</p>
          <Link className={styles.backBtn} href="/admin">
            {t.backToDashboard}
          </Link>
        </section>
      </div>
    )
  }

  const applyPreset = (provider: 'resend' | 'custom') => {
    setSaveErrorCode(null)
    setSettings((current) => ({
      ...current,
      provider,
      ...(provider === 'resend'
        ? { host: 'smtp.resend.com', port: 465, security: 'tls' as const, username: 'resend' }
        : {}),
    }))
  }

  const save = async () => {
    if (saving) return
    setSaving(true)
    setSaveErrorCode(null)
    setSaveNotice('')
    try {
      const response = await fetch(routes.api.emailSettingsSave, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...settings, password: password || null }),
      })
      const data = (await response.json().catch(() => ({}))) as { settings?: SettingsView; error?: string }
      if (response.status === 200 && data.settings) {
        setSettings(data.settings)
        setPassword('')
        setSaveNotice(t.saved)
      } else {
        setSaveErrorCode(data.error ?? 'SAVE_FAILED')
      }
    } finally {
      setSaving(false)
    }
  }

  const sendTest = async () => {
    if (testing || lockSeconds > 0) return
    setTesting(true)
    setTestError(null)
    setTestNotice('')
    try {
      const target = testTo.trim()
      const response = await fetch(routes.api.emailSettingsTest, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(target ? { to: target } : {}),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; detail?: string; retryAfterSeconds?: number }
      if (response.status === 200) {
        setTestNotice(t.testOk(target || userEmail))
      } else if (response.status === 429) {
        const retry = typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0 ? data.retryAfterSeconds : 60
        setLockSeconds(retry)
      } else {
        setTestError({ code: data.error ?? 'SEND_FAILED', detail: data.detail })
      }
    } finally {
      setTesting(false)
    }
  }

  const fieldErrorText = (code: keyof typeof t.errors): string | null =>
    saveErrorCode === code ? t.errors[code] : null

  return (
    <div className={styles.page} data-testid="email-settings-page">
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>{t.title}</h1>
          <p className={styles.subtitle}>{t.subtitle}</p>
        </div>
        <button className={styles.primary} type="button" disabled={loading || saving} onClick={() => void save()}>
          {saving ? t.saving : t.save}
        </button>
      </header>

      {loading ? <p className={styles.hint} role="status">{t.loading}</p> : null}

      <div className={styles.grid}>
        <div className={styles.mainCol}>
          <div className={styles.bannerWarn}>
            <span className={styles.bannerTitle}>{t.purposeTitle}</span>
            <span>{t.purposeBody}</span>
          </div>

          {saveNotice ? <div className={styles.bannerSuccess} role="status">{saveNotice}</div> : null}
          {saveErrorCode && !(saveErrorCode in t.errors) ? (
            <div className={styles.bannerError} role="alert">{t.errors.SAVE_FAILED}</div>
          ) : null}

          <section className={styles.panel}>
            <label className={styles.toggleRow}>
              <span className={styles.toggleText}>
                <span className={styles.toggleTitle}>{t.enabled}</span>
                <span className={styles.toggleDesc}>{t.enabledDesc}</span>
              </span>
              <input
                type="checkbox"
                className={styles.toggleCheck}
                checked={settings.enabled}
                onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })}
              />
            </label>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="email-provider">{t.provider}</label>
              <select
                id="email-provider"
                className={styles.input}
                value={settings.provider}
                onChange={(event) => applyPreset(event.target.value as 'resend' | 'custom')}
              >
                <option value="resend">{t.resend}</option>
                <option value="custom">{t.custom}</option>
              </select>
            </div>

            <div className={styles.rowThree}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="email-host">{t.host}</label>
                <input
                  id="email-host"
                  className={`${styles.input}${fieldErrorText('HOST_REQUIRED') ? ` ${styles.inputError}` : ''}`}
                  aria-invalid={Boolean(fieldErrorText('HOST_REQUIRED'))}
                  aria-describedby={fieldErrorText('HOST_REQUIRED') ? 'email-host-error' : undefined}
                  value={settings.host}
                  onChange={(event) => setSettings({ ...settings, host: event.target.value })}
                />
                {fieldErrorText('HOST_REQUIRED') ? (
                  <p id="email-host-error" className={styles.inlineError} role="alert">{fieldErrorText('HOST_REQUIRED')}</p>
                ) : null}
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="email-port">{t.port}</label>
                <input
                  id="email-port"
                  className={`${styles.input}${fieldErrorText('PORT_INVALID') ? ` ${styles.inputError}` : ''}`}
                  inputMode="numeric"
                  aria-invalid={Boolean(fieldErrorText('PORT_INVALID'))}
                  aria-describedby={fieldErrorText('PORT_INVALID') ? 'email-port-error' : undefined}
                  value={settings.port || ''}
                  onChange={(event) => setSettings({ ...settings, port: Number(event.target.value) || 0 })}
                />
                {fieldErrorText('PORT_INVALID') ? (
                  <p id="email-port-error" className={styles.inlineError} role="alert">{fieldErrorText('PORT_INVALID')}</p>
                ) : null}
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="email-security">{t.security}</label>
                <select
                  id="email-security"
                  className={styles.input}
                  value={settings.security}
                  onChange={(event) => setSettings({ ...settings, security: event.target.value as SettingsView['security'] })}
                >
                  <option value="tls">{t.tls}</option>
                  <option value="starttls">{t.starttls}</option>
                  <option value="none">{t.none}</option>
                </select>
              </div>
            </div>

            <div className={styles.row}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="email-username">{t.username}</label>
                <input
                  id="email-username"
                  className={styles.input}
                  autoComplete="off"
                  value={settings.username}
                  onChange={(event) => setSettings({ ...settings, username: event.target.value })}
                />
              </div>

              <div className={styles.field}>
                <div className={styles.labelRow}>
                  <label className={styles.label} htmlFor="email-password">{t.password}</label>
                  <span className={settings.passwordConfigured ? styles.badgeConfigured : styles.badgeMissing}>
                    {settings.passwordConfigured ? t.passwordConfigured : t.passwordNotConfigured}
                  </span>
                </div>
                <input
                  id="email-password"
                  className={`${styles.input}${fieldErrorText('PASSWORD_REQUIRED') ? ` ${styles.inputError}` : ''}`}
                  type="password"
                  autoComplete="new-password"
                  placeholder={t.passwordKeep}
                  aria-invalid={Boolean(fieldErrorText('PASSWORD_REQUIRED'))}
                  aria-describedby={fieldErrorText('PASSWORD_REQUIRED') ? 'email-password-error' : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                {fieldErrorText('PASSWORD_REQUIRED') ? (
                  <p id="email-password-error" className={styles.inlineError} role="alert">{fieldErrorText('PASSWORD_REQUIRED')}</p>
                ) : null}
              </div>
            </div>

            <div className={styles.row}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="email-from-address">{t.fromAddress}</label>
                <input
                  id="email-from-address"
                  className={`${styles.input}${fieldErrorText('FROM_ADDRESS_INVALID') ? ` ${styles.inputError}` : ''}`}
                  type="email"
                  aria-invalid={Boolean(fieldErrorText('FROM_ADDRESS_INVALID'))}
                  aria-describedby={fieldErrorText('FROM_ADDRESS_INVALID') ? 'email-from-error' : undefined}
                  value={settings.fromAddress}
                  onChange={(event) => setSettings({ ...settings, fromAddress: event.target.value })}
                />
                {fieldErrorText('FROM_ADDRESS_INVALID') ? (
                  <p id="email-from-error" className={styles.inlineError} role="alert">{fieldErrorText('FROM_ADDRESS_INVALID')}</p>
                ) : null}
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="email-from-name">{t.fromName}</label>
                <input
                  id="email-from-name"
                  className={styles.input}
                  value={settings.fromName}
                  onChange={(event) => setSettings({ ...settings, fromName: event.target.value })}
                />
              </div>
            </div>
          </section>
        </div>

        <aside className={styles.sideCol}>
          <section className={styles.panel} aria-labelledby="dns-checklist-heading">
            <h2 id="dns-checklist-heading" className={styles.panelTitle}>{t.dnsTitle}</h2>
            <p className={styles.hint}>{t.dnsIntro}</p>
            <ul className={styles.dnsList}>
              <li className={styles.dnsItem}>
                <span>{t.dnsSpf}</span>
                <span className={styles.tagRequired}>{t.tagRequired}</span>
              </li>
              <li className={styles.dnsItem}>
                <span>{t.dnsDkim}</span>
                <span className={styles.tagRequired}>{t.tagRequired}</span>
              </li>
              <li className={styles.dnsItem}>
                <span>{t.dnsDmarc}</span>
                <span className={styles.tagRecommended}>{t.tagRecommended}</span>
              </li>
              <li className={styles.dnsItem}>
                <span>{t.dnsMx}</span>
                <span className={styles.tagNotNeeded}>{t.tagNotNeeded}</span>
              </li>
            </ul>
          </section>

          <section className={styles.panel} aria-labelledby="test-email-heading">
            <h2 id="test-email-heading" className={styles.panelTitle}>{t.testTitle}</h2>
            <p className={styles.hint}>{t.testIntro}</p>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="email-test-to">{t.testTo}</label>
              <input
                id="email-test-to"
                className={styles.input}
                type="email"
                value={testTo}
                onChange={(event) => setTestTo(event.target.value)}
              />
            </div>

            <button
              className={styles.secondary}
              type="button"
              disabled={loading || testing || saving || lockSeconds > 0 || !settings.enabled}
              onClick={() => void sendTest()}
            >
              {testing ? t.testing : t.testButton}
            </button>

            {lockSeconds > 0 ? (
              <div className={styles.bannerWarn} role="alert">{t.rateLimited(lockSeconds)}</div>
            ) : null}

            {testNotice ? (
              <div className={styles.bannerSuccess} role="status">{testNotice}</div>
            ) : null}

            {testError ? (
              <div className={styles.bannerError} role="alert">
                {testError.code === 'SEND_FAILED' ? (
                  <>
                    <span className={styles.bannerTitle}>{t.testFailedTitle}</span>
                    <span>{t.testFailedHint}</span>
                    {testError.detail ? <div className={styles.diagnosticBox}>{testError.detail}</div> : null}
                  </>
                ) : (
                  <span>
                    {testError.code in t.errors
                      ? t.errors[testError.code as keyof typeof t.errors]
                      : testError.code}
                  </span>
                )}
              </div>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  )
}

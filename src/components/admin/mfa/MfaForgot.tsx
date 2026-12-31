'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useTranslation } from '@payloadcms/ui'
import { adminRoutes } from '../../../lib/http/admin-routes'
import { MfaAuthShell } from './MfaAuthShell'
import styles from './mfa.module.css'

const copy = {
  en: {
    title: 'Reset password with TOTP',
    subtitle: 'Enter your email and authenticator code (or a one-time recovery code) to set a new password.',
    noticeTitle: 'Security notice: password recovery never uses email',
    noticeBody: 'Accounts without TOTP cannot self-reset. Contact an administrator to reset your account or verify identity.',
    email: 'Email',
    emailPlaceholder: 'editor@yyh-archive.test',
    code: '6-digit TOTP code or recovery code',
    codePlaceholder: '000 000 or K7M4P-9R2XQ',
    newPassword: 'New password (at least 12 characters)',
    confirmPassword: 'Confirm new password',
    submit: 'Reset password',
    submitting: 'Resetting…',
    mismatch: 'Passwords do not match.',
    tooShort: 'Password must be at least 12 characters.',
    failed: 'Password reset could not be completed. Check your details and try again, or contact an administrator.',
    rateLimitedTitle: 'Too many attempts',
    rateLimited: (seconds: number) => `Too many attempts. Please try again in ${seconds} seconds.`,
    successTitle: 'Password updated',
    successBody: 'All existing admin sessions across every device have been invalidated (session epoch incremented). Sign in again with your new password and authenticator.',
    backToLogin: 'Back to login',
  },
  zh: {
    title: '使用 TOTP 重置密码',
    subtitle: '输入账号邮箱与验证器动态码（或一次性恢复码）即可设置新密码。',
    noticeTitle: '安全声明：绝不使用邮件找回密码',
    noticeBody: '未绑定 TOTP 的账号无法自助重置，请联系管理员重置账号或核验身份。',
    email: '电子邮箱',
    emailPlaceholder: 'editor@yyh-archive.test',
    code: '6 位 TOTP 动态码或一次性恢复码',
    codePlaceholder: '000 000 或 K7M4P-9R2XQ',
    newPassword: '新密码（至少 12 位）',
    confirmPassword: '确认新密码',
    submit: '重置密码',
    submitting: '正在重置…',
    mismatch: '两次输入的密码不一致。',
    tooShort: '密码长度至少为 12 位。',
    failed: '无法完成密码重置，请检查信息后重试，或联系管理员。',
    rateLimitedTitle: '尝试次数过多',
    rateLimited: (seconds: number) => `尝试次数过多，请在 ${seconds} 秒后重试。`,
    successTitle: '密码已更新',
    successBody: '所有设备上的历史后台会话已立即失效（会话版本已递增），请使用新密码与验证器重新登录。',
    backToLogin: '返回登录',
  },
} as const

export function MfaForgot() {
  const { i18n } = useTranslation()
  const language = i18n.language === 'zh' ? 'zh' : 'en'
  const t = copy[language]
  const routes = adminRoutes()

  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [lockSeconds, setLockSeconds] = useState(0)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (lockSeconds <= 0) return
    const timer = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [lockSeconds])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || lockSeconds > 0) return
    setError('')
    if (password.length < 12) {
      setError(t.tooShort)
      return
    }
    if (password !== confirm) {
      setError(t.mismatch)
      return
    }
    setBusy(true)
    try {
      const response = await fetch(routes.api.mfaPasswordReset, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, code, password }),
      })
      const data = (await response.json().catch(() => ({}))) as { retryAfterSeconds?: number }
      if (response.status === 200) {
        setDone(true)
      } else if (response.status === 429) {
        const retry = typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0 ? data.retryAfterSeconds : 60
        setLockSeconds(retry)
      } else {
        setError(t.failed)
      }
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <MfaAuthShell>
        <h1 className={styles.heading}>{t.successTitle}</h1>
        <div className={styles.bannerSuccess} role="status">
          <span className={styles.bannerTitle}>{t.successTitle}</span>
          <span>{t.successBody}</span>
        </div>
        <Link className={styles.primary} href="/admin/login">
          {t.backToLogin}
        </Link>
      </MfaAuthShell>
    )
  }

  return (
    <MfaAuthShell>
      <h1 className={styles.heading}>{t.title}</h1>
      <p className={styles.subtitle}>{t.subtitle}</p>

      <div className={styles.bannerWarn}>
        <span className={styles.bannerTitle}>{t.noticeTitle}</span>
        <span>{t.noticeBody}</span>
      </div>

      {error ? (
        <div className={styles.bannerError} role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      {lockSeconds > 0 ? (
        <div className={styles.bannerWarn} role="alert">
          <span className={styles.bannerTitle}>{t.rateLimitedTitle}</span>
          <span>{t.rateLimited(lockSeconds)}</span>
        </div>
      ) : null}

      <form className={styles.form} onSubmit={submit}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="reset-email">
            {t.email}
            <span className={styles.requiredMark} aria-hidden="true">*</span>
          </label>
          <input
            id="reset-email"
            className={styles.input}
            type="email"
            autoComplete="username"
            placeholder={t.emailPlaceholder}
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="reset-code">
            {t.code}
            <span className={styles.requiredMark} aria-hidden="true">*</span>
          </label>
          <input
            id="reset-code"
            className={`${styles.input} ${styles.inputMono}`}
            autoComplete="one-time-code"
            placeholder={t.codePlaceholder}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>

        <div className={styles.fieldRow}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="reset-password">
              {t.newPassword}
              <span className={styles.requiredMark} aria-hidden="true">*</span>
            </label>
            <input
              id="reset-password"
              className={styles.input}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="reset-confirm">
              {t.confirmPassword}
              <span className={styles.requiredMark} aria-hidden="true">*</span>
            </label>
            <input
              id="reset-confirm"
              className={styles.input}
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          </div>
        </div>

        <button
          className={styles.primary}
          type="submit"
          disabled={busy || lockSeconds > 0 || !email.trim() || !code.trim() || !password || !confirm}
        >
          {busy ? t.submitting : t.submit}
        </button>
      </form>

      <Link className={styles.linkAnchor} href="/admin/login">
        {t.backToLogin}
      </Link>
    </MfaAuthShell>
  )
}

'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useTranslation } from '@payloadcms/ui'
import { adminRoutes } from '../../../lib/http/admin-routes'
import { MfaAuthShell } from './MfaAuthShell'
import styles from './mfa.module.css'

type Stage = 'credentials' | 'challenge' | 'enrollment'
type CodeMode = 'totp' | 'recovery'

const copy = {
  en: {
    title: 'Sign in to Admin',
    subtitle: 'Mandatory two-factor authentication (TOTP) is enabled for all accounts. Enter your email and password to continue.',
    email: 'Email',
    emailPlaceholder: 'editor@yyh-archive.test',
    password: 'Password',
    passwordPlaceholder: 'Enter your password',
    login: 'Continue',
    submitting: 'Verifying…',
    lockedButton: (seconds: number) => `Locked (retry in ${seconds}s)`,
    challengeTitle: 'Two-factor verification',
    challengeSubtitle: 'This account is protected by TOTP. Verification is required before a session is issued.',
    accountLabel: 'Account:',
    backToPassword: 'Back to password',
    totpTab: '6-digit TOTP code',
    recoveryTab: 'One-time recovery code',
    totpLabel: '6-digit verification code',
    totpPlaceholder: '000 000',
    totpHelp: 'Open your authenticator app and enter the current 6-digit code.',
    recoveryLabel: 'One-time recovery code (XXXXX-XXXXX)',
    recoveryPlaceholder: 'K7M4P-9R2XQ',
    recoveryHelp: 'Each recovery code works once and is removed immediately after use.',
    verify: 'Verify and sign in',
    verifying: 'Signing in…',
    setupTitle: 'TOTP setup required',
    setupRequired: 'This account must bind a TOTP authenticator before accessing the admin panel.',
    continueSetup: 'Continue to TOTP setup',
    invalidCredentialsTitle: 'Unable to sign in',
    invalidCredentials: 'Invalid email or password.',
    invalidCode: 'Invalid verification code. Check your authenticator clock or recovery code and try again.',
    invalidChallengeTitle: 'Sign-in challenge expired',
    invalidChallenge: 'Your 5-minute verification challenge expired. Please return to step 1 and enter your email and password again.',
    backToLogin: 'Back to login',
    rateLimitedTitle: 'Too many attempts',
    rateLimited: (seconds: number) => `Too many failed attempts. Please try again in ${seconds} seconds.`,
    forgotLink: 'Forgot password? Reset with TOTP or recovery code',
  },
  zh: {
    title: '登录管理后台',
    subtitle: '全员已启用强制双因素验证（TOTP 验证器）。请输入邮箱与密码继续。',
    email: '电子邮箱',
    emailPlaceholder: 'editor@yyh-archive.test',
    password: '密码',
    passwordPlaceholder: '请输入密码',
    login: '继续验证',
    submitting: '正在验证…',
    lockedButton: (seconds: number) => `已锁定（${seconds} 秒后重试）`,
    challengeTitle: '二次身份验证',
    challengeSubtitle: '此账号已启用 TOTP 保护，验证通过后才会建立后台会话。',
    accountLabel: '当前验证账号：',
    backToPassword: '返回重输密码',
    totpTab: 'TOTP 6 位动态码',
    recoveryTab: '一次性恢复码',
    totpLabel: '6 位动态码',
    totpPlaceholder: '000 000',
    totpHelp: '打开验证器 App，输入当前 30 秒周期内的 6 位数字。',
    recoveryLabel: '一次性恢复码（XXXXX-XXXXX）',
    recoveryPlaceholder: 'K7M4P-9R2XQ',
    recoveryHelp: '每条恢复码仅能使用一次；消费后将从剩余列表中立即移除。',
    verify: '验证并进入后台',
    verifying: '正在进入后台…',
    setupTitle: '需要绑定验证器',
    setupRequired: '此账号须先绑定 TOTP 验证器方可进入后台。',
    continueSetup: '前往绑定 TOTP 验证器',
    invalidCredentialsTitle: '无法登录',
    invalidCredentials: '邮箱或密码错误。',
    invalidCode: '验证码无效，请核对验证器时间或恢复码后重试。',
    invalidChallengeTitle: '登录验证已过期',
    invalidChallenge: '5 分钟二次验证挑战已失效，请返回第一阶段重新输入邮箱和密码。',
    backToLogin: '返回登录',
    rateLimitedTitle: '尝试次数过多',
    rateLimited: (seconds: number) => `连续失败次数过多，账号暂已锁定，请在 ${seconds} 秒后重试。`,
    forgotLink: '忘记密码？使用 TOTP 或恢复码重置',
  },
} as const

function maskEmail(raw: string): string {
  const trimmed = raw.trim()
  const at = trimmed.indexOf('@')
  if (at <= 1) return trimmed
  return `${trimmed[0]}***${trimmed.slice(at)}`
}

async function postJson(path: string, body: Record<string, string>): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  return { status: response.status, data: (await response.json().catch(() => ({}))) as Record<string, unknown> }
}

export function MfaLogin() {
  const router = useRouter()
  const { i18n } = useTranslation()
  const language = i18n.language === 'zh' ? 'zh' : 'en'
  const t = copy[language]
  const routes = adminRoutes()

  const [stage, setStage] = useState<Stage>('credentials')
  const [mode, setMode] = useState<CodeMode>('totp')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState('')
  const [challengeExpired, setChallengeExpired] = useState(false)
  const [error, setError] = useState('')
  const [lockSeconds, setLockSeconds] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (lockSeconds <= 0) return
    const timer = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [lockSeconds])

  const resetToCredentials = () => {
    setStage('credentials')
    setMode('totp')
    setCode('')
    setChallenge('')
    setChallengeExpired(false)
    setError('')
    setLockSeconds(0)
  }

  const submitCredentials = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || lockSeconds > 0) return
    setBusy(true)
    setError('')
    try {
      const { status, data } = await postJson(routes.api.mfaLogin, { email, password })
      if (status === 429) {
        const retry = typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0 ? data.retryAfterSeconds : 60
        setLockSeconds(retry)
        setError('')
      } else if (status !== 200) {
        setError(t.invalidCredentials)
      } else if (data.mfaRequired === true && typeof data.challenge === 'string') {
        setChallenge(data.challenge)
        setChallengeExpired(false)
        setCode('')
        setStage('challenge')
      } else if (typeof data.enrollmentToken === 'string') {
        window.sessionStorage.setItem('yyh-mfa-enroll-token', data.enrollmentToken)
        setStage('enrollment')
        router.push('/admin/mfa-setup')
      } else {
        setError(t.invalidCredentials)
      }
    } finally {
      setBusy(false)
    }
  }

  const submitCode = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || lockSeconds > 0 || challengeExpired) return
    setBusy(true)
    setError('')
    try {
      const { status, data } = await postJson(routes.api.mfaVerify, { challenge, code })
      if (status === 200) {
        router.replace('/admin')
        router.refresh()
        return
      }
      if (status === 429) {
        const retry = typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0 ? data.retryAfterSeconds : 60
        setLockSeconds(retry)
      } else if (data.error === 'INVALID_CHALLENGE') {
        setChallengeExpired(true)
        setError('')
      } else {
        setError(t.invalidCode)
      }
    } finally {
      setBusy(false)
    }
  }

  if (stage === 'enrollment') {
    return (
      <MfaAuthShell>
        <h1 className={styles.heading}>{t.setupTitle}</h1>
        <p className={styles.hint}>{t.setupRequired}</p>
        <Link className={styles.primary} href="/admin/mfa-setup">
          {t.continueSetup}
        </Link>
      </MfaAuthShell>
    )
  }

  if (stage === 'challenge') {
    const codeHelpId = 'mfa-code-help'
    const codeErrorId = 'mfa-code-error'
    return (
      <MfaAuthShell>
        <h1 className={styles.heading}>{t.challengeTitle}</h1>
        <p className={styles.subtitle}>{t.challengeSubtitle}</p>

        <div className={styles.accountRow}>
          <span>
            {t.accountLabel} <span className={styles.accountEmail}>{maskEmail(email)}</span>
          </span>
          <button type="button" className={styles.linkButton} onClick={resetToCredentials}>
            {t.backToPassword}
          </button>
        </div>

        {challengeExpired ? (
          <div className={styles.bannerWarn} role="alert">
            <span className={styles.bannerTitle}>{t.invalidChallengeTitle}</span>
            <span>{t.invalidChallenge}</span>
            <div>
              <button type="button" className={styles.secondary} onClick={resetToCredentials}>
                {t.backToLogin}
              </button>
            </div>
          </div>
        ) : null}

        {lockSeconds > 0 ? (
          <div className={styles.bannerWarn} role="alert">
            <span className={styles.bannerTitle}>{t.rateLimitedTitle}</span>
            <span>{t.rateLimited(lockSeconds)}</span>
          </div>
        ) : null}

        <div className={styles.segmented} role="tablist" aria-label={t.challengeTitle}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'totp'}
            className={`${styles.segmentBtn}${mode === 'totp' ? ` ${styles.segmentBtnActive}` : ''}`}
            onClick={() => { setMode('totp'); setCode(''); setError('') }}
          >
            {t.totpTab}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'recovery'}
            className={`${styles.segmentBtn}${mode === 'recovery' ? ` ${styles.segmentBtnActive}` : ''}`}
            onClick={() => { setMode('recovery'); setCode(''); setError('') }}
          >
            {t.recoveryTab}
          </button>
        </div>

        <form className={styles.form} onSubmit={submitCode}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="mfa-code">
              {mode === 'totp' ? t.totpLabel : t.recoveryLabel}
              <span className={styles.requiredMark} aria-hidden="true">*</span>
            </label>
            <input
              id="mfa-code"
              className={`${styles.input} ${styles.inputMono}${error ? ` ${styles.inputError}` : ''}`}
              autoComplete={mode === 'totp' ? 'one-time-code' : 'off'}
              inputMode={mode === 'totp' ? 'numeric' : 'text'}
              placeholder={mode === 'totp' ? t.totpPlaceholder : t.recoveryPlaceholder}
              aria-describedby={error ? `${codeErrorId} ${codeHelpId}` : codeHelpId}
              aria-invalid={Boolean(error)}
              disabled={busy || challengeExpired || lockSeconds > 0}
              autoFocus
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            {error ? (
              <p id={codeErrorId} className={styles.inlineError} role="alert">{error}</p>
            ) : null}
            <p id={codeHelpId} className={styles.hint}>
              {mode === 'totp' ? t.totpHelp : t.recoveryHelp}
            </p>
          </div>

          <button
            className={styles.primary}
            type="submit"
            disabled={busy || challengeExpired || lockSeconds > 0 || code.trim().length === 0}
          >
            {lockSeconds > 0 ? t.lockedButton(lockSeconds) : busy ? t.verifying : t.verify}
          </button>
        </form>
      </MfaAuthShell>
    )
  }

  return (
    <MfaAuthShell>
      <h1 className={styles.heading}>{t.title}</h1>
      <p className={styles.subtitle}>{t.subtitle}</p>

      {error ? (
        <div className={styles.bannerError} role="alert">
          <span className={styles.bannerTitle}>{t.invalidCredentialsTitle}</span>
          <span>{error}</span>
        </div>
      ) : null}

      {lockSeconds > 0 ? (
        <div className={styles.bannerWarn} role="alert">
          <span className={styles.bannerTitle}>{t.rateLimitedTitle}</span>
          <span>{t.rateLimited(lockSeconds)}</span>
        </div>
      ) : null}

      <form className={styles.form} onSubmit={submitCredentials}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="mfa-email">
            {t.email}
            <span className={styles.requiredMark} aria-hidden="true">*</span>
          </label>
          <input
            id="mfa-email"
            className={`${styles.input}${error ? ` ${styles.inputError}` : ''}`}
            type="email"
            autoComplete="username"
            placeholder={t.emailPlaceholder}
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="mfa-password">
            {t.password}
            <span className={styles.requiredMark} aria-hidden="true">*</span>
          </label>
          <input
            id="mfa-password"
            className={`${styles.input}${error ? ` ${styles.inputError}` : ''}`}
            type="password"
            autoComplete="current-password"
            placeholder={t.passwordPlaceholder}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        <button
          className={styles.primary}
          type="submit"
          disabled={busy || lockSeconds > 0 || !email.trim() || !password}
        >
          {lockSeconds > 0 ? t.lockedButton(lockSeconds) : busy ? t.submitting : t.login}
        </button>
      </form>

      <Link className={styles.linkAnchor} href="/admin/forgot">
        {t.forgotLink}
      </Link>
    </MfaAuthShell>
  )
}

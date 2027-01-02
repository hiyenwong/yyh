'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from '@payloadcms/ui'
import { adminRoutes } from '../../../lib/http/admin-routes'
import { MfaAuthShell } from './MfaAuthShell'
import styles from './mfa.module.css'

type Stage = 'loading' | 'enroll' | 'codes' | 'stale' | 'error'

// Why an activation failed, when it was not the code: the server said it could not finish, or
// no usable answer came back at all.
type ActivationFault = 'server' | 'network'

type Enrollment =
  | { kind: 'ready'; secret: string; qrDataUrl: string }
  | { kind: 'expired' }
  | { kind: 'failure' }

const copy = {
  en: {
    loading: 'Preparing your authenticator setup…',
    title: 'First sign-in: bind authenticator app',
    subtitle: 'By security policy, every admin account must complete TOTP enrollment before accessing admin content or APIs.',
    scan: 'QR code generated locally on this server (PNG Data URL). Your secret never leaves the server or calls external APIs.',
    manual: 'Manual entry key (Base32)',
    copyKey: 'Copy key',
    keyCopied: 'Key copied to clipboard',
    confirm: 'Enter the 6-digit code from your authenticator to activate',
    codePlaceholder: '000000',
    activate: 'Activate & generate recovery codes',
    activating: 'Activating…',
    codesTitle: 'Save your one-time recovery codes now',
    codesWarnTitle: 'Shown once only',
    codesHint: 'Save these one-time recovery codes now. Each works once and they will not be shown again after you leave or refresh this page.',
    copyAll: 'Copy all',
    allCopied: 'All recovery codes copied',
    downloadTxt: 'Download .txt',
    savedConfirm: 'I have saved these 10 recovery codes in a safe place',
    enter: 'Enter admin panel',
    invalidCode: 'Invalid code. Check your authenticator clock (±30s tolerance) and try again.',
    rateLimitedTitle: 'Too many attempts',
    rateLimited: (seconds: number) => `Too many attempts. Please try again in ${seconds} seconds.`,
    expiredTitle: 'Setup session expired (401)',
    expired: 'No valid enrollment token was found, or the 10-minute temporary session expired. Accounts without TOTP cannot access any admin data. Please sign in again.',
    failureTitle: 'Setup failed',
    failure: 'Could not prepare TOTP enrollment. Please sign in again.',
    staleTitle: 'Setup key no longer valid',
    stale: 'The key for this setup no longer exists. Generate a new QR code, delete the entry you just added to your authenticator app, then scan the new one.',
    regenerate: 'Generate a new QR code',
    faultTitle: 'Setup could not be completed',
    fault: {
      server: 'The server hit an error, and this attempt was not counted. Try again shortly with the current code from your authenticator. If it keeps failing, contact an administrator.',
      network: 'No valid response from the server. Check your connection and try again.',
    },
    backToLogin: 'Back to login',
  },
  zh: {
    loading: '正在准备验证器二维码…',
    title: '首次登录：绑定验证器 App',
    subtitle: '按安全策略，所有后台账号须先完成 TOTP 验证器绑定，方可访问后台内容与接口。',
    scan: '二维码由服务端本地生成（PNG Data URL），密钥绝不出服务器，不请求任何外部 API。',
    manual: '手动输入密钥（Base32）',
    copyKey: '复制密钥',
    keyCopied: '已复制密钥到剪贴板',
    confirm: '输入验证器中的 6 位动态码以激活',
    codePlaceholder: '000000',
    activate: '激活并生成恢复码',
    activating: '正在激活…',
    codesTitle: '请立即保存一次性恢复码',
    codesWarnTitle: '仅展示一次',
    codesHint: '请立即保存这些一次性恢复码：每条仅能使用一次，离开或刷新本页面后不再显示。',
    copyAll: '复制全部',
    allCopied: '已复制全部恢复码',
    downloadTxt: '下载 .txt',
    savedConfirm: '我已将这 10 组恢复码妥善保存在安全位置',
    enter: '进入管理后台',
    invalidCode: '验证码无效，请核对验证器时间（允许 ±30 秒误差）后重试。',
    rateLimitedTitle: '尝试次数过多',
    rateLimited: (seconds: number) => `尝试次数过多，请在 ${seconds} 秒后重试。`,
    expiredTitle: '绑定会话已失效（401）',
    expired: '未检测到有效的首次绑定令牌，或该 10 分钟临时会话已过期。未完成 TOTP 绑定的账号无法访问后台任何数据，请重新登录。',
    failureTitle: '准备绑定失败',
    failure: '无法准备 TOTP 绑定，请重新登录。',
    staleTitle: '绑定密钥已失效',
    stale: '本次绑定的密钥已不存在。请重新生成二维码，删除验证器 App 中刚添加的旧条目，再扫描新码。',
    regenerate: '重新生成二维码',
    faultTitle: '暂时无法完成绑定',
    fault: {
      server: '服务器出错，本次不计入尝试次数。请稍后用验证器中的当前验证码重试；多次失败请联系管理员。',
      network: '未收到服务器的正常响应。请检查网络后重试。',
    },
    backToLogin: '返回登录',
  },
} as const

function groupBase32Secret(secret: string): string[] {
  const clean = secret.replace(/\s+/g, '')
  const groups: string[] = []
  for (let index = 0; index < clean.length; index += 4) {
    groups.push(clean.slice(index, index + 4))
  }
  return groups
}

async function enrollFetch(path: string, token: string, body?: Record<string, string>): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `MFA ${token}` },
    credentials: 'include',
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: response.status, data: (await response.json().catch(() => ({}))) as Record<string, unknown> }
}

async function requestEnrollment(path: string): Promise<Enrollment> {
  const token = window.sessionStorage.getItem('yyh-mfa-enroll-token')
  if (!token) return { kind: 'expired' }
  try {
    const { status, data } = await enrollFetch(path, token)
    if (status === 200 && typeof data.secret === 'string' && typeof data.qrDataUrl === 'string') {
      return { kind: 'ready', secret: data.secret, qrDataUrl: data.qrDataUrl }
    }
    return { kind: status === 401 ? 'expired' : 'failure' }
  } catch {
    return { kind: 'failure' }
  }
}

export function MfaSetup() {
  const router = useRouter()
  const { i18n } = useTranslation()
  const language = i18n.language === 'zh' ? 'zh' : 'en'
  const t = copy[language]
  const routes = adminRoutes()

  const [stage, setStage] = useState<Stage>('loading')
  const [secret, setSecret] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const [savedChecked, setSavedChecked] = useState(false)
  const [keyCopied, setKeyCopied] = useState(false)
  const [codesCopied, setCodesCopied] = useState(false)
  const [errorReason, setErrorReason] = useState<'expired' | 'failure' | null>(null)
  const [inlineError, setInlineError] = useState('')
  const [lockSeconds, setLockSeconds] = useState(0)
  const [busy, setBusy] = useState(false)
  const [fault, setFault] = useState<ActivationFault | null>(null)
  const [reloading, setReloading] = useState(false)
  const regenerateRef = useRef<HTMLButtonElement | null>(null)

  const showEnrollment = useCallback((enrollment: Enrollment) => {
    if (enrollment.kind === 'ready') {
      setSecret(enrollment.secret)
      setQrDataUrl(enrollment.qrDataUrl)
      setStage('enroll')
    } else {
      setErrorReason(enrollment.kind)
      setStage('error')
    }
  }, [])

  useEffect(() => {
    let active = true
    void requestEnrollment(routes.api.mfaEnrollBegin).then((enrollment) => {
      if (active) showEnrollment(enrollment)
    })
    return () => { active = false }
  }, [routes.api.mfaEnrollBegin, showEnrollment])

  useEffect(() => {
    if (stage === 'stale') regenerateRef.current?.focus()
  }, [stage])

  const regenerate = async () => {
    setReloading(true)
    const enrollment = await requestEnrollment(routes.api.mfaEnrollBegin)
    setCode('')
    setKeyCopied(false)
    setReloading(false)
    showEnrollment(enrollment)
  }

  useEffect(() => {
    if (lockSeconds <= 0) return
    const timer = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [lockSeconds])

  const copyText = async (value: string, onSuccess: () => void) => {
    try {
      await navigator.clipboard.writeText(value)
      onSuccess()
    } catch {
      // Clipboard API may be unavailable on non-HTTPS origins; keep UI non-crashing.
    }
  }

  const downloadCodes = () => {
    const content = [
      'YYH Archive Admin — One-Time Recovery Codes (HIY-9)',
      'Each code works once. Store in a password manager or offline vault.',
      '',
      ...codes,
      '',
    ].join('\n')
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'yyh-recovery-codes.txt'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const activate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || lockSeconds > 0) return
    const token = window.sessionStorage.getItem('yyh-mfa-enroll-token')
    if (!token) {
      setErrorReason('expired')
      setStage('error')
      return
    }
    setBusy(true)
    setInlineError('')
    setFault(null)
    try {
      const { status, data } = await enrollFetch(routes.api.mfaEnrollVerify, token, { code: code.replace(/\s+/g, '') })
      if (status === 200 && Array.isArray(data.recoveryCodes)) {
        window.sessionStorage.removeItem('yyh-mfa-enroll-token')
        setCodes(data.recoveryCodes.filter((entry): entry is string => typeof entry === 'string'))
        setStage('codes')
        return
      }
      if (status === 401) {
        setErrorReason('expired')
        setStage('error')
      } else if (status === 429) {
        const retry = typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0 ? data.retryAfterSeconds : 60
        setLockSeconds(retry)
      } else if (data.error === 'INVALID_CODE') {
        setInlineError(t.invalidCode)
      } else if (data.error === 'NO_PENDING_ENROLLMENT') {
        setStage('stale')
      } else {
        setFault(data.error === 'ENROLL_FAILED' ? 'server' : 'network')
      }
    } catch {
      setFault('network')
    } finally {
      setBusy(false)
    }
  }

  if (stage === 'loading') {
    return (
      <MfaAuthShell wide>
        <h1 className={styles.heading}>{t.title}</h1>
        <p className={styles.hint} role="status">{t.loading}</p>
      </MfaAuthShell>
    )
  }

  if (stage === 'stale') {
    return (
      <MfaAuthShell>
        <h1 className={styles.heading}>{t.title}</h1>
        <div className={styles.bannerError} role="alert">
          <span className={styles.bannerTitle}>{t.staleTitle}</span>
          <span>{t.stale}</span>
        </div>
        <button ref={regenerateRef} className={styles.primary} type="button" disabled={reloading} onClick={() => void regenerate()}>
          {reloading ? t.loading : t.regenerate}
        </button>
      </MfaAuthShell>
    )
  }

  if (stage === 'error') {
    const isExpired = errorReason === 'expired'
    return (
      <MfaAuthShell>
        <h1 className={styles.heading}>{t.title}</h1>
        <div className={styles.bannerError} role="alert">
          <span className={styles.bannerTitle}>{isExpired ? t.expiredTitle : t.failureTitle}</span>
          <span>{isExpired ? t.expired : t.failure}</span>
        </div>
        <Link className={styles.primary} href="/admin/login">
          {t.backToLogin}
        </Link>
      </MfaAuthShell>
    )
  }

  if (stage === 'codes') {
    return (
      <MfaAuthShell wide>
        <h1 className={styles.heading}>{t.codesTitle}</h1>
        <div className={styles.bannerWarn} role="alert">
          <span className={styles.bannerTitle}>{t.codesWarnTitle}</span>
          <span>{t.codesHint}</span>
        </div>

        <div className={styles.codesGrid} data-testid="recovery-codes-grid">
          {codes.map((entry) => (
            <div key={entry} className={styles.codeItem}>{entry}</div>
          ))}
        </div>

        <div className={styles.inlineActions}>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => void copyText(codes.join('\n'), () => setCodesCopied(true))}
          >
            {t.copyAll}
          </button>
          <button type="button" className={styles.secondary} onClick={downloadCodes}>
            {t.downloadTxt}
          </button>
          {codesCopied ? <span className={styles.statusText} role="status">{t.allCopied}</span> : null}
        </div>

        <label className={styles.checkboxRow}>
          <input
            type="checkbox"
            checked={savedChecked}
            onChange={(event) => setSavedChecked(event.target.checked)}
          />
          <span>{t.savedConfirm}</span>
        </label>

        <button
          className={styles.primary}
          type="button"
          disabled={!savedChecked}
          onClick={() => {
            router.replace('/admin')
            router.refresh()
          }}
        >
          {t.enter}
        </button>
      </MfaAuthShell>
    )
  }

  const secretGroups = groupBase32Secret(secret)
  const digitsOnly = code.replace(/\s+/g, '')

  return (
    <MfaAuthShell wide>
      <h1 className={styles.heading}>{t.title}</h1>
      <p className={styles.subtitle}>{t.subtitle}</p>

      <div className={styles.qrLayout}>
        <div className={styles.qrBox}>
          {qrDataUrl ? (
            // Server-generated offline PNG data URL; next/image does not optimize dynamic data URLs.
            // eslint-disable-next-line @next/next/no-img-element
            <img className={styles.qrImg} src={qrDataUrl} alt="TOTP QR code" width={200} height={200} />
          ) : null}
        </div>
        <div className={styles.qrMeta}>
          <p className={styles.hint}>{t.scan}</p>
          <span className={styles.label}>{t.manual}</span>
          <div className={styles.secretBox} data-testid="mfa-manual-secret" aria-label={t.manual}>
            {secretGroups.map((group, index) => (
              <span key={`${group}-${index}`} className={styles.secretGroup}>{group}</span>
            ))}
          </div>
          <div className={styles.inlineActions}>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => void copyText(secret, () => setKeyCopied(true))}
            >
              {t.copyKey}
            </button>
            {keyCopied ? <span className={styles.statusText} role="status">{t.keyCopied}</span> : null}
          </div>
        </div>
      </div>

      {lockSeconds > 0 ? (
        <div className={styles.bannerWarn} role="alert">
          <span className={styles.bannerTitle}>{t.rateLimitedTitle}</span>
          <span>{t.rateLimited(lockSeconds)}</span>
        </div>
      ) : null}

      {fault ? (
        <div className={styles.bannerError} role="alert">
          <span className={styles.bannerTitle}>{t.faultTitle}</span>
          <span>{t.fault[fault]}</span>
        </div>
      ) : null}

      <form className={styles.form} onSubmit={activate}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="totp-confirm">
            {t.confirm}
            <span className={styles.requiredMark} aria-hidden="true">*</span>
          </label>
          <input
            id="totp-confirm"
            className={`${styles.input} ${styles.inputMono}${inlineError ? ` ${styles.inputError}` : ''}`}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={t.codePlaceholder}
            aria-describedby={inlineError ? 'totp-confirm-error' : undefined}
            aria-invalid={Boolean(inlineError)}
            disabled={busy || lockSeconds > 0}
            autoFocus
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          {inlineError ? (
            <p id="totp-confirm-error" className={styles.inlineError} role="alert">{inlineError}</p>
          ) : null}
        </div>
        <button
          className={styles.primary}
          type="submit"
          disabled={busy || lockSeconds > 0 || !/^\d{6}$/.test(digitsOnly)}
        >
          {busy ? t.activating : t.activate}
        </button>
      </form>
    </MfaAuthShell>
  )
}

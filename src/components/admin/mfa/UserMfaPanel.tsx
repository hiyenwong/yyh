'use client'

import { useEffect, useRef, useState } from 'react'
import { useDocumentInfo, useFormFields, useTranslation } from '@payloadcms/ui'
import { adminRoutes } from '../../../lib/http/admin-routes'
import styles from './mfa.module.css'

const copy = {
  en: {
    heading: 'Two-factor authentication status (Admin read-only)',
    createHint: 'Newly created accounts will be required to enroll a TOTP authenticator on their first sign-in.',
    statusLabel: 'TOTP enrollment status',
    enrolled: 'Enrolled',
    notEnrolled: 'Not enrolled',
    enrolledAtLabel: 'Last enrolled at',
    description: 'Clears the user authenticator secret and remaining recovery codes, immediately invalidating all existing sessions. The user must re-enroll on next sign-in.',
    resetButton: 'Reset MFA',
    modalTitle: 'Reset MFA for this user?',
    modalIntro: 'You are about to reset MFA for the following account (cannot be undone):',
    bullet1: 'Immediately clears the TOTP secret, any pending secret, and all one-time recovery codes.',
    bullet2: 'Increments session epoch (sessionEpoch + 1), immediately signing out all active sessions across devices.',
    bullet3: 'Requires the user to bind a new TOTP authenticator app on their next sign-in.',
    cancel: 'Cancel',
    confirm: 'Confirm MFA reset',
    resetting: 'Resetting…',
    success: 'MFA has been reset and all active sessions for this user have been invalidated.',
    failed: 'Could not reset MFA. Check your permissions and try again.',
  },
  zh: {
    heading: '双因素验证状态（管理员只读）',
    createHint: '新建账号在首次登录时将被强制引导绑定 TOTP 验证器。',
    statusLabel: 'TOTP 绑定状态',
    enrolled: '已绑定',
    notEnrolled: '未绑定',
    enrolledAtLabel: '最近绑定时间',
    description: '清空对方验证器密钥与剩余恢复码，立即失效其全部历史会话；对方下次登录须重新绑定。',
    resetButton: '重置 MFA',
    modalTitle: '确认重置该用户的 MFA？',
    modalIntro: '即将对以下账号执行 MFA 重置（不可撤销）：',
    bullet1: '立即清空 TOTP 密钥、未激活临时密钥与全部一次性恢复码。',
    bullet2: '递增会话版本（sessionEpoch + 1），立刻踢出该用户所有在线设备会话。',
    bullet3: '该用户下次用密码登录时将被强制引导重新绑定验证器 App。',
    cancel: '取消',
    confirm: '确认重置 MFA',
    resetting: '正在重置…',
    success: '已重置该用户的 MFA，其所有在线会话均已失效。',
    failed: '重置 MFA 失败，请确认管理员权限后重试。',
  },
} as const

export function UserMfaPanel() {
  const { id } = useDocumentInfo()
  const { i18n } = useTranslation()
  const language = i18n.language === 'zh' ? 'zh' : 'en'
  const t = copy[language]
  const routes = adminRoutes()

  const email = useFormFields(([fields]) => (typeof fields.email?.value === 'string' ? fields.email.value : ''))
  const formTotpEnabled = useFormFields(([fields]) => fields.totpEnabled?.value === true)
  const formEnrolledAt = useFormFields(([fields]) => (typeof fields.mfaEnrolledAt?.value === 'string' ? fields.mfaEnrolledAt.value : null))

  const [resetDone, setResetDone] = useState(false)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const cancelRef = useRef<HTMLButtonElement | null>(null)

  const totpEnabled = resetDone ? false : formTotpEnabled
  const mfaEnrolledAt = resetDone ? null : formEnrolledAt

  const closeModal = () => {
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  useEffect(() => {
    if (!open) return
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        setOpen(false)
        requestAnimationFrame(() => triggerRef.current?.focus())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy])

  if (!id) {
    return (
      <section className={styles.userPanel}>
        <h3 className={styles.userPanelTitle}>{t.heading}</h3>
        <p className={styles.hint}>{t.createHint}</p>
      </section>
    )
  }

  const confirmReset = async () => {
    if (busy || !email) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch(routes.api.mfaReset, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email }),
      })
      if (response.status === 200) {
        setResetDone(true)
        setNotice(t.success)
        closeModal()
      } else {
        setError(t.failed)
      }
    } catch {
      setError(t.failed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={styles.userPanel} data-testid="user-mfa-panel">
      <h3 className={styles.userPanelTitle}>{t.heading}</h3>
      <div className={styles.userMetaGrid}>
        <div className={styles.userMetaItem}>
          <span className={styles.userMetaLabel}>{t.statusLabel}</span>
          <span className={totpEnabled ? styles.badgeEnrolled : styles.badgeUnenrolled} data-testid="user-totp-badge">
            {totpEnabled ? t.enrolled : t.notEnrolled}
          </span>
        </div>
        <div className={styles.userMetaItem}>
          <span className={styles.userMetaLabel}>{t.enrolledAtLabel}</span>
          <span className={styles.userMetaValue} data-testid="user-mfa-enrolled-at">
            {mfaEnrolledAt ?? '—'}
          </span>
        </div>
      </div>

      <p className={styles.hint}>{t.description}</p>

      {notice ? <div className={styles.bannerSuccess} role="status">{notice}</div> : null}
      {error && !open ? <div className={styles.bannerError} role="alert">{error}</div> : null}

      <button
        ref={triggerRef}
        type="button"
        className={styles.dangerOutline}
        disabled={!totpEnabled || !email}
        onClick={() => { setError(''); setOpen(true) }}
      >
        {t.resetButton}
      </button>

      {open ? (
        <div
          className={styles.modalBackdrop}
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) closeModal()
          }}
        >
          <div
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-mfa-modal-title"
            aria-describedby="reset-mfa-modal-desc"
          >
            <h2 id="reset-mfa-modal-title" className={styles.modalTitle}>{t.modalTitle}</h2>
            <p id="reset-mfa-modal-desc" className={styles.hint}>{t.modalIntro}</p>
            <div className={styles.modalEmailBox}>{email}</div>
            <ul className={styles.modalList}>
              <li>{t.bullet1}</li>
              <li>{t.bullet2}</li>
              <li>{t.bullet3}</li>
            </ul>
            {error ? <div className={styles.bannerError} role="alert">{error}</div> : null}
            <div className={styles.modalActions}>
              <button
                ref={cancelRef}
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={closeModal}
              >
                {t.cancel}
              </button>
              <button
                type="button"
                className={styles.dangerSolid}
                disabled={busy}
                onClick={() => void confirmReset()}
              >
                {busy ? t.resetting : t.confirm}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}

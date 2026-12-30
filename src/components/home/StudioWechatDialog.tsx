'use client'

import { useId, useRef, useState } from 'react'
import type { Locale } from '../../i18n/locale'
import type { ArchiveImage } from '../../lib/content/types'
import { WorkImage } from '../archive/WorkImage'
import styles from './studio-contact.module.css'

export function WechatIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 32 32" width="20" height="20" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M24.765 18.281c.658-.009 1.188-.54 1.197-1.197v-.001c0-.664-.532-1.197-1.197-1.197s-1.197.533-1.197 1.197c0 .667.533 1.197 1.197 1.197zm-5.9 0c.658-.009 1.188-.54 1.197-1.197v-.001c0-.664-.533-1.197-1.197-1.197-.667 0-1.197.533-1.197 1.197 0 .667.532 1.197 1.197 1.197zm8.756 6.72c-.143.081-.238.231-.238.404 0 .031.003.062.009.092v-.003c0 .064 0 .129.033.196.131.556.392 1.441.392 1.475 0 .097.033.163.033.229a.293.293 0 0 1-.294.293c-.067 0-.099-.032-.164-.064l-1.932-1.115a.93.93 0 0 0-.459-.131c-.097 0-.196 0-.261.032-.917.263-1.867.393-2.881.393-4.88 0-8.809-3.276-8.809-7.34 0-4.063 3.929-7.34 8.809-7.34 4.879 0 8.808 3.277 8.808 7.34 0 2.196-1.179 4.195-3.045 5.539zm-5.39-14.202c-.11-.004-.24-.006-.374-.007-5.565 0-10.141 3.813-10.141 8.673 0 .739.107 1.453.304 2.133h-.119a12.7 12.7 0 0 1-3.539-.514l.094.023c-.099-.033-.197-.033-.296-.033-.207.005-.399.065-.562.167l.005-.003-2.331 1.34c-.067.033-.132.067-.197.067a.36.36 0 0 1-.36-.36c0-.099.032-.164.065-.263.032-.032.328-1.112.492-1.765 0-.067.032-.164.032-.229a.75.75 0 0 0-.295-.589C3.943 17.834 2.532 15.447 2.532 12.797 2.532 7.926 7.292 4 13.132 4c5.02 0 9.24 2.892 10.297 6.797zM15.359 11.356c.764 0 1.368-.636 1.368-1.368 0-.764-.604-1.368-1.368-1.368s-1.368.604-1.368 1.368.604 1.368 1.368 1.368zm-7.014 0c.764 0 1.369-.636 1.369-1.368 0-.764-.605-1.368-1.369-1.368-.763 0-1.368.604-1.368 1.368s.605 1.368 1.368 1.368z" />
    </svg>
  )
}

export function MailIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 32 32" width="20" height="20" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M4 4h24c.736 0 1.333.597 1.333 1.333v21.333c0 .736-.597 1.333-1.333 1.333H4c-.736 0-1.333-.597-1.333-1.333V5.333C2.667 4.597 3.264 4 4 4zm22.667 5.651-10.571 9.467-10.763-9.496v15.712h21.333V9.651zM6.015 6.667l10.067 8.883 9.921-8.883H6.015z" />
    </svg>
  )
}

export function StudioWechatDialog({
  locale,
  wechatId,
  wechatQr,
  triggerClassName,
}: {
  locale: Locale
  wechatId?: string
  wechatQr?: ArchiveImage
  triggerClassName: string
}) {
  const zh = locale === 'zh'
  const headingId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const openDialog = () => {
    const dialog = dialogRef.current
    if (!dialog) return
    setCopied(false)
    if (!dialog.open) dialog.showModal()
    setOpen(true)
  }

  const closeDialog = () => {
    const dialog = dialogRef.current
    if (dialog?.open) dialog.close()
  }

  const handleClose = () => {
    setOpen(false)
    setCopied(false)
    triggerRef.current?.focus()
  }

  const copyWechatId = async () => {
    if (!wechatId || !navigator.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(wechatId)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openDialog}
      >
        <WechatIcon />
        <span>WeChat</span>
      </button>
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby={headingId}
        onClose={handleClose}
        onClick={(event) => {
          if (event.target === dialogRef.current) closeDialog()
        }}
      >
        <div className={styles.panel}>
          <div className={styles.header}>
            <h2 id={headingId}>WeChat</h2>
            <button
              type="button"
              className={styles.close}
              aria-label={zh ? '关闭微信弹窗' : 'Close WeChat dialog'}
              onClick={closeDialog}
            >
              ×
            </button>
          </div>
          {open && wechatQr && (
            <div className={styles.qrWrap}>
              <WorkImage
                image={{ ...wechatQr, alt: wechatQr.alt || (zh ? '工作室微信二维码' : 'Studio WeChat QR code') }}
                priority
                sizes="(max-width: 760px) 70vw, 240px"
              />
            </div>
          )}
          {wechatId && (
            <div className={styles.idRow}>
              <p className={styles.idText}>
                <span>{zh ? '微信号：' : 'WeChat ID: '}</span>
                <code>{wechatId}</code>
              </p>
              <button type="button" className={styles.copyButton} onClick={copyWechatId}>
                {copied ? (zh ? '已复制' : 'Copied') : (zh ? '复制' : 'Copy')}
              </button>
            </div>
          )}
          <span className="sr-only" role="status" aria-live="polite">
            {copied ? (zh ? '微信号已复制' : 'WeChat ID copied') : ''}
          </span>
        </div>
      </dialog>
    </>
  )
}

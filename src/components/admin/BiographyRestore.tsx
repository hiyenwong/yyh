'use client'

import { Banner, Button, Modal, toast, useConfig, useDocumentInfo, useForm, useLocale, useModal, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useEffect, useRef, useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import styles from './biography-restore.module.css'

type Failure = { unknown: boolean; reason?: 'permission' | 'lock' }

// Keeps the native biography restore request sequence and successful form reset. Failed reads can
// be retried; a write without a receipt is uncertain and is never automatically retried.
export function BiographyRestore() {
  const { collectionSlug, id, hasPublishedDoc, unpublishedVersionCount, docPermissions, isTrashed,
    incrementVersionCount, setData, setMostRecentVersionIsAutosaved, setUnpublishedVersionCount } = useDocumentInfo()
  const { config: { routes: { api } } } = useConfig()
  const { code } = useLocale()
  const { i18n, t } = useTranslation()
  const { reset } = useForm()
  const { openModal, closeModal, isModalOpen } = useModal()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<Failure>()
  const active = useRef(false)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const ui = i18n.language
  const modal = `biography-restore-${id}`
  const open = isModalOpen(modal)
  useEffect(() => { if (open) document.getElementById(`${modal}-confirm`)?.focus() }, [open, modal])
  const status = hasPublishedDoc ? (unpublishedVersionCount > 0 ? 'changed' : 'published') : 'draft'
  const url = formatAdminURL({ apiRoute: api, path: `/${collectionSlug}/${id}?${new URLSearchParams({ locale: code, 'fallback-locale': 'null', depth: '0' })}` })
  const close = () => {
    closeModal(modal)
    requestAnimationFrame(() => {
      // An unacknowledged write can legitimately activate Payload's stale-data guard. Keep its
      // keyboard focus instead of moving focus behind that modal or accepting an unknown version.
      const stale = document.querySelector<HTMLButtonElement>('#document-stale-data[open] #document-stale-data-reload')
      if (stale) stale.focus()
      else trigger.current?.focus()
    })
  }
  const restore = async () => {
    if (active.current) return
    active.current = true
    setPending(true)
    setFailure(undefined)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    let writing = false
    try {
      const options = { credentials: 'include' as const, headers: { 'Accept-Language': ui, 'Content-Type': 'application/json' }, signal: controller.signal }
      const read = await fetch(url, options)
      if (!read.ok) { setFailure({ unknown: false, reason: read.status === 403 ? 'permission' : read.status === 423 ? 'lock' : undefined }); return }
      const body: Record<string, unknown> = await read.json()
      writing = true
      const response = await fetch(url, { ...options, method: 'PATCH', body: JSON.stringify(body) })
      if (!response.ok) {
        setFailure({ unknown: response.status >= 500, reason: response.status === 403 ? 'permission' : response.status === 423 ? 'lock' : undefined })
        return
      }
      const answer = await response.json() as { doc?: Record<string, unknown>; message?: string }
      if (!answer.doc) { setFailure({ unknown: true }); return }
      await reset(answer.doc)
      setData(answer.doc)
      incrementVersionCount()
      setMostRecentVersionIsAutosaved(false)
      setUnpublishedVersionCount(0)
      toast.success(answer.message ?? t('general:success'))
      close()
    } catch {
      setFailure({ unknown: writing })
    } finally {
      clearTimeout(timer)
      active.current = false
      setPending(false)
    }
  }
  const title = failure ? (failure.unknown ? adminMessage(ui, 'Restore result unconfirmed', '无法确认还原结果') : adminMessage(ui, 'Restore failed', '还原失败')) : t('version:confirmRevertToSaved')
  const message = failure?.reason === 'permission' ? adminMessage(ui, 'You do not have permission to restore this record.', '你没有还原此记录的权限。')
    : failure?.reason === 'lock' ? adminMessage(ui, 'Another user is editing this record. You cannot save changes right now. Try again later.', '其他用户正在编辑此记录，暂时无法保存。请稍后重试。')
      : failure?.unknown ? adminMessage(ui, 'The connection was interrupted. We could not confirm whether the record was restored. Reconnect and check the current version before trying again.', '连接已中断，无法确认是否已还原。请重新连接并核对当前版本后再试。')
        : adminMessage(ui, 'The restore request could not be completed. Check your connection and try again.', '无法完成还原请求。请检查网络连接后重试。')
  return <div className="status">
    <div className="status__value-wrap">
      <span className="status__label">{t('version:status')}: </span><span className="status__value">{t(`version:${status}`)}</span>
      {!isTrashed && docPermissions?.update && hasPublishedDoc && status === 'changed' && <> — <button
        className="status__action" id="action-revert-to-published" type="button" ref={trigger}
        onClick={() => { setFailure(undefined); openModal(modal) }}
      >{t('version:revertToPublished')}</button></>}
    </div>
    {open && <Modal slug={modal} aria-labelledby={`${modal}-title`} className={`confirmation-modal ${styles.modal}`} closeOnBlur={false}>
      <div className="confirmation-modal__wrapper" aria-busy={pending}
        onKeyDown={event => { if (event.key === 'Escape' && !pending) { event.preventDefault(); close() } }}>
        <div className="confirmation-modal__content">
          <h1 id={`${modal}-title`}>{title}</h1>
          {failure ? <div role="alert"><Banner type="error">{message}</Banner></div> : <p>{t('version:aboutToRevertToPublished')}</p>}
        </div>
        <div className="confirmation-modal__controls">
          <Button buttonStyle="secondary" disabled={pending} onClick={close}>{failure ? adminMessage(ui, 'Close', '关闭') : t('general:cancel')}</Button>
          {!failure?.unknown && <Button id={`${modal}-confirm`} disabled={pending} onClick={() => void restore()}>
            {pending ? adminMessage(ui, 'Restoring…', '还原中…') : failure ? adminMessage(ui, 'Retry', '重试') : t('general:confirm')}
          </Button>}
        </div>
      </div>
    </Modal>}
  </div>
}

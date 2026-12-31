'use client'

import { getTranslation } from '@payloadcms/translations'
import {
  ConfirmationModal, FormSubmit, toast, useConfig, useDocumentInfo, useForm, useFormModified, useLocale, useModal, useTranslation,
} from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { asLanguage, otherLanguage, readPath, sameValue, sharedFields, type LanguageStatus } from '../../lib/content/languages'
import { languageName } from './LanguageStatus'
import styles from './language-status.module.css'
import { useLanguageStatus } from './useLanguageStatus'
import { useRetrySubmit } from './useRetrySubmit'

type Pending = { isOtherPublic: boolean; changes: string[] }

// Publishes the language being edited. Payload's own button publishes every language at once.
export function PublishLanguage() {
  const { config: { routes }, getEntityConfig } = useConfig()
  const {
    collectionSlug, hasPublishPermission, hasPublishedDoc, id, setHasPublishedDoc, setMostRecentVersionIsAutosaved,
    setUnpublishedVersionCount, unpublishedVersionCount, uploadStatus,
  } = useDocumentInfo()
  const { getData } = useForm()
  const submit = useRetrySubmit()
  const isModified = useFormModified()
  const { openModal } = useModal()
  const { i18n } = useTranslation()
  const ui = i18n.language
  const language = asLanguage(useLocale().code)
  const { load, status } = useLanguageStatus()
  const [pending, setPending] = useState<Pending>({ isOtherPublic: false, changes: [] })
  if (!collectionSlug || !hasPublishPermission) return null

  const modalSlug = `publish-language-${id ?? 'new'}`
  const name = languageName(ui, language)
  const other = languageName(ui, otherLanguage(language))
  const label = adminMessage(ui, `Publish ${name}`, `发布${name}`)
  const saved = status?.languages[language]
  const canPublish = uploadStatus !== 'uploading'
    && (isModified || !hasPublishedDoc || unpublishedVersionCount > 0 || Boolean(saved && (saved.hasChanges || !saved.isPublished)))

  // Compares the form with what visitors see now, so the dialog names what changes for both.
  const changedShared = (current: LanguageStatus): string[] => {
    const data = getData()
    return sharedFields(getEntityConfig({ collectionSlug })?.fields ?? [])
      .filter(({ path, isReadOnly }) => !isReadOnly && !sameValue(readPath(data, path), current.shared[path]))
      .map(({ label: fieldLabel, path }) => typeof fieldLabel === 'string' || (typeof fieldLabel === 'object' && fieldLabel)
        ? getTranslation(fieldLabel as Record<string, string>, i18n) : path)
  }

  const ask = async () => {
    try {
      const current = await load()
      const isOtherPublic = Boolean(current?.languages[otherLanguage(language)].isPublished)
      setPending({ isOtherPublic, changes: current && isOtherPublic ? changedShared(current) : [] })
      openModal(modalSlug)
    } catch (error) {
      console.error(error)
      toast.error(adminMessage(ui, 'The publication status could not be loaded. Try again.', '无法读取发布状态，请重试。'))
    }
  }

  const publish = async () => {
    // Without the fallback setting, the response would fill empty fields of the form with the other language.
    const query = new URLSearchParams({ depth: '0', 'fallback-locale': 'null', locale: language, publishSpecificLocale: language })
    const result = await submit({
      action: formatAdminURL({ apiRoute: routes.api, path: `/${collectionSlug}${id ? `/${id}` : ''}?${query}` }),
      method: id ? 'PATCH' : 'POST', overrides: { _status: 'published' },
    })
    if (!result?.res.ok) return
    setUnpublishedVersionCount(0)
    setMostRecentVersionIsAutosaved(false)
    setHasPublishedDoc(true)
  }

  return <>
    <FormSubmit buttonId="action-save" type="button" size="medium" disabled={!canPublish} onClick={ask}>{label}</FormSubmit>
    <ConfirmationModal
      modalSlug={modalSlug} heading={label} confirmLabel={label} onConfirm={publish}
      confirmingLabel={adminMessage(ui, 'Publishing…', '正在发布…')} cancelLabel={adminMessage(ui, 'Cancel', '取消')}
      body={<div className={styles.confirm}>
        <p>{pending.isOtherPublic
          ? adminMessage(ui, `Only the ${name} text is published. The public ${other} text stays as it is.`, `只发布${name}文字，已公开的${other}文字保持不变。`)
          : adminMessage(ui, `Only the ${name} page is published. ${other} stays hidden.`, `只发布${name}页面，${other}仍不公开。`)}</p>
        {pending.changes.length > 0 && <>
          <p>{adminMessage(ui, `These changes are shared and also appear on the ${other} page:`, `以下内容两种语言共用，${other}页面也会同时更新：`)}</p>
          <ul>{pending.changes.map((change) => <li key={change}>{change}</li>)}</ul>
        </>}
      </div>}
    />
  </>
}

'use client'

import { FormSubmit, useConfig, useDocumentInfo, useEditDepth, useForm, useFormModified, useHotkey, useLocale, useOperation, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useCallback, useRef } from 'react'
import { submitKeepingInFlightChanges } from './keepingInFlightChanges'
import { dispatchBeforeSave, dispatchSaveOutcome } from './published-at-events'

const baseClass = 'save-draft'

// Payload's own save-draft button merges the server's answer with acceptValues: true, so text
// typed into the rich text while the request flies is wiped from the form when the answer lands
// and the form forgets it was modified (HIY-81). This button mirrors Payload's SaveDraftButton
// but answers like autosave: in-flight changes survive the merge and ride the next save.
export function SaveDraftKeepingChanges() {
  const { config: { routes: { api } } } = useConfig()
  const { id, collectionSlug, globalSlug, setUnpublishedVersionCount, uploadStatus } = useDocumentInfo()
  const modified = useFormModified()
  const { code: locale } = useLocale()
  const ref = useRef<HTMLButtonElement | null>(null)
  const editDepth = useEditDepth()
  const { t } = useTranslation()
  const form = useForm()
  const operation = useOperation()
  const disabled = (operation === 'update' && !modified) || uploadStatus === 'uploading'

  const saveDraft = useCallback(async () => {
    if (disabled) return
    const search = `?locale=${locale}&depth=0&fallback-locale=null&draft=true`
    let action
    let method = 'POST'
    if (collectionSlug) {
      action = formatAdminURL({ apiRoute: api, path: `/${collectionSlug}${id ? `/${id}` : ''}${search}` })
      if (id) method = 'PATCH'
    }
    if (globalSlug) {
      action = formatAdminURL({ apiRoute: api, path: `/globals/${globalSlug}${search}` })
    }
    dispatchBeforeSave(form.formRef.current)
    let result
    try {
      result = await submitKeepingInFlightChanges(form, { action, method, overrides: { _status: 'draft' }, skipValidation: true })
    } catch (error) {
      form.setModified(true)
      dispatchSaveOutcome(form.formRef.current, false)
      throw error
    }
    if (result?.res?.ok) {
      setUnpublishedVersionCount((count) => count + 1)
      dispatchSaveOutcome(form.formRef.current, true)
    } else {
      form.setModified(true)
      dispatchSaveOutcome(form.formRef.current, false)
    }
  }, [form, disabled, collectionSlug, globalSlug, api, locale, id, setUnpublishedVersionCount])

  useHotkey({ cmdCtrlKey: true, editDepth, keyCodes: ['s'] }, (e) => {
    if (disabled) {
      // absorb the event
    }
    e.preventDefault()
    e.stopPropagation()
    if (ref?.current) ref.current.click()
  })

  return (
    <FormSubmit buttonId="action-save-draft" buttonStyle="secondary" className={baseClass} disabled={disabled}
      onClick={() => void saveDraft()} ref={ref} size="medium" type="button">
      {t('version:saveDraft')}
    </FormSubmit>
  )
}

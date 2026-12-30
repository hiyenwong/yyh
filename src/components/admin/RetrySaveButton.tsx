'use client'

import { FormSubmit, useDocumentInfo, useEditDepth, useForm, useFormModified, useHotkey, useOperation, useTranslation } from '@payloadcms/ui'
import { useCallback, useRef } from 'react'
import { submitKeepingInFlightChanges } from './keepingInFlightChanges'
import { useRetrySubmit } from './useRetrySubmit'

export function RetrySaveButton({ label }: { label?: string }) {
  const { uploadStatus } = useDocumentInfo()
  const modified = useFormModified()
  const operation = useOperation()
  const editDepth = useEditDepth()
  const { t } = useTranslation()
  const form = useForm()
  // HIY-81 meets HIY-48: the save answer merges like autosave (edits made while the request
  // flies survive the merge and ride the next save), and a refused save still leaves the form
  // retryable. The retry wrapper (HIY-48) sits outside the keeping-changes submit (HIY-81), so
  // neither overwrites the other: refusal re-dirties the form; success keeps in-flight changes.
  const submit = useRetrySubmit(useCallback((options) => submitKeepingInFlightChanges(form, options), [form]))
  const ref = useRef<HTMLButtonElement>(null)
  const disabled = (operation === 'update' && !modified) || uploadStatus === 'uploading'
  useHotkey({ cmdCtrlKey: true, editDepth, keyCodes: ['s'] }, (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!disabled) ref.current?.click()
  })
  return <FormSubmit ref={ref} buttonId="action-save" size="medium" type="button" disabled={disabled}
    onClick={() => { if (!disabled) void submit() }}
  >{label ?? t('general:save')}</FormSubmit>
}

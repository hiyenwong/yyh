'use client'

import { FormSubmit, useDocumentInfo, useEditDepth, useForm, useFormModified, useHotkey, useOperation, useTranslation } from '@payloadcms/ui'
import { useRef } from 'react'
import { submitKeepingInFlightChanges } from './keepingInFlightChanges'

// Payload's own save button merges the server's answer with acceptValues: true, so text typed
// into the rich text while the request flies is wiped from the form when the answer lands and
// the form forgets it was modified (HIY-81). This button mirrors Payload's SaveButton but
// answers like autosave: in-flight changes survive the merge and ride the next save.
export function SaveKeepingChanges({ label: labelProp }: { label?: string }) {
  const { uploadStatus } = useDocumentInfo()
  const { t } = useTranslation()
  const form = useForm()
  const modified = useFormModified()
  const label = labelProp || t('general:save')
  const ref = useRef<HTMLButtonElement | null>(null)
  const editDepth = useEditDepth()
  const operation = useOperation()
  const disabled = (operation === 'update' && !modified) || uploadStatus === 'uploading'

  useHotkey({ cmdCtrlKey: true, editDepth, keyCodes: ['s'] }, (e) => {
    if (disabled) {
      // absorb the event
    }
    e.preventDefault()
    e.stopPropagation()
    if (ref?.current) ref.current.click()
  })

  const handleSubmit = () => {
    if (uploadStatus === 'uploading') return
    return void submitKeepingInFlightChanges(form, {})
  }

  return (
    <FormSubmit buttonId="action-save" disabled={disabled} onClick={handleSubmit} ref={ref} size="medium" type="button">
      {label}
    </FormSubmit>
  )
}

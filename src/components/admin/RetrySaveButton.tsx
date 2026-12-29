'use client'

import { FormSubmit, useDocumentInfo, useEditDepth, useFormModified, useHotkey, useOperation, useTranslation } from '@payloadcms/ui'
import { useRef } from 'react'
import { useRetrySubmit } from './useRetrySubmit'

export function RetrySaveButton({ label }: { label?: string }) {
  const { uploadStatus } = useDocumentInfo()
  const modified = useFormModified()
  const operation = useOperation()
  const editDepth = useEditDepth()
  const { t } = useTranslation()
  const submit = useRetrySubmit()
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

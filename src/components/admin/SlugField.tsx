'use client'

import {
  FieldError, TextInput, useConfig, useDocumentInfo, useField, useForm, useFormFields, useFormProcessing, useLocale, useTranslation,
} from '@payloadcms/ui'
import type { TextFieldClientProps } from 'payload'
import { formatAdminURL } from 'payload/shared'
import { useCallback, useState, type ChangeEvent } from 'react'
import { adminMessage } from '../../i18n/admin'
import { addressHelp, addressLabel, addressPlaceholder, isAddressError, isFixedGenre, regenerateText } from '../../lib/content/address-text'
import { submitKeepingInFlightChanges } from './keepingInFlightChanges'
import { dispatchBeforeSave, dispatchSaveOutcome } from './published-at-events'
import styles from './address.module.css'
import { useLanguageStatus } from './useLanguageStatus'
import { useRetrySubmit } from './useRetrySubmit'

// After a refused draft save Payload does not count the form as submitted, and its next look at the
// form skips validation for drafts and drops the field's error, leaving only a toast. So the
// refusal is kept here until the address is edited or a save goes through.
function useRefusal(path: string, value: string | undefined, savedAt: unknown): string | undefined {
  const current = useFormFields(([fields]) => {
    const field = fields[path]
    return field?.valid === false && isAddressError(field.errorMessage) ? field.errorMessage : undefined
  })
  const [seen, setSeen] = useState<string>()
  const [refusal, setRefusal] = useState<{ message: string; value?: string; savedAt: unknown }>()
  if (current !== seen) {
    setSeen(current)
    if (current) setRefusal({ message: current, value, savedAt })
  }
  return refusal && refusal.value === value && refusal.savedAt === savedAt ? refusal.message : undefined
}

// HIY-67: the address of a record. It is locked once visitors may have seen it (and for the
// genres the site names), and can be made again from the present title until then.
export function SlugField({ field, path, readOnly }: TextFieldClientProps) {
  const { value, setValue, showError, errorMessage } = useField<string>({ potentiallyStalePath: path })
  const { collectionSlug, id, savedDocumentData, setUnpublishedVersionCount } = useDocumentInfo()
  const refusedWith = useRefusal(path, value, savedDocumentData?.updatedAt)
  const hasError = showError || Boolean(refusedWith)
  const { config: { routes: { api } } } = useConfig()
  const { i18n } = useTranslation()
  const { code: locale } = useLocale()
  const form = useForm()
  const dispatch = useFormFields(([, dispatchFields]) => dispatchFields)
  const isProcessing = useFormProcessing()
  const isTerm = collectionSlug === 'taxonomyTerms'
  const { status } = useLanguageStatus(!isTerm)
  const isFixed = isTerm && isFixedGenre(savedDocumentData?.kind, savedDocumentData?.slug)
  const isPublished = Boolean(status?.publishedOnce)
  const isLocked = isFixed || isPublished
  const say = (text: { en: string; zh: string }) => adminMessage(i18n.language, text.en, text.zh)

  const submit = useRetrySubmit(useCallback((options) => submitKeepingInFlightChanges(form, options), [form]))
  // One save that also asks the server for a new address. It carries the changes on the page.
  const regenerate = useCallback(async () => {
    const search = `?locale=${locale}&depth=0&fallback-locale=null&regenerateSlug=true${isTerm ? '' : '&draft=true'}`
    const action = formatAdminURL({ apiRoute: api, path: `/${collectionSlug}/${id}${search}` })
    // The merge keeps whatever the editor typed last. Here the answer has to replace it.
    const typed = form.getField(path)
    if (typed) dispatch({ type: 'UPDATE_MANY', formState: { [path]: { ...typed, isModified: false } } })
    dispatchBeforeSave(form.formRef.current)
    let isSaved = false
    try {
      isSaved = Boolean(await submit({ action, method: 'PATCH', ...(!isTerm && { overrides: { _status: 'draft' }, skipValidation: true }) }))
    } finally {
      dispatchSaveOutcome(form.formRef.current, isSaved)
    }
    if (isSaved && !isTerm) setUnpublishedVersionCount((count) => count + 1)
  }, [api, collectionSlug, dispatch, form, id, isTerm, locale, path, setUnpublishedVersionCount, submit])

  // The button waits until it is known that the record was never public.
  const canRegenerate = Boolean(id) && !readOnly && !isLocked && (isTerm || Boolean(status))
  const help = addressHelp({
    isNew: !id, isTerm, isBiography: collectionSlug === 'biographyEvents', isFixed, isPublished,
    // A reader is not told the publication status, and it takes a moment to arrive for anyone.
    isUnknown: Boolean(id) && (Boolean(readOnly) || (!isTerm && !status)),
    error: refusedWith ?? (showError ? errorMessage : undefined),
  })

  return (
    <div className={isLocked ? `${styles.address} ${styles.locked}` : styles.address}>
      <TextInput
        path={path}
        label={field.label ?? addressLabel}
        value={value ?? ''}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setValue(event.target.value)}
        readOnly={readOnly || isLocked}
        showError={hasError}
        Error={refusedWith ? <FieldError path={path} message={refusedWith} showError /> : undefined}
        placeholder={id ? undefined : addressPlaceholder}
        AfterInput={canRegenerate && (
          <div className={styles.regenerate}>
            <button type="button" className={styles.button} disabled={isProcessing} onClick={() => void regenerate()}>
              {say(regenerateText.button)}
            </button>
            <p className={styles.caption}>{say(isTerm ? regenerateText.savesAtOnce : regenerateText.savesDraft)}</p>
          </div>
        )}
        Description={(
          <div className={`field-description ${styles.help}`}>
            {help.map(({ text, isStrong }) => <p key={text.en}>{isStrong ? <b>{say(text)}</b> : say(text)}</p>)}
          </div>
        )}
      />
    </div>
  )
}

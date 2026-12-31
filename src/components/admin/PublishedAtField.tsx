'use client'

import { useDocumentInfo, useField, useFormModified, useTranslation } from '@payloadcms/ui'
import type { DateFieldClientProps } from 'payload'
import { useCallback, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { datePrecisionLengths, isDatePrecision, type DatePrecision } from '../../lib/content/dates'
import {
  copyForUi,
  dateError,
  formatReadOnlyPublishedAt,
  normalizeDateInput,
  PUBLISHED_AT_PLACEHOLDERS,
  PUBLISHED_AT_PRECISIONS,
  realDate,
  shownPublishedAt,
  storedPublishedAt,
  type StoredPublishedAt,
} from '../../lib/content/published-at'
import { scrollToField } from './narrow-bar'
import {
  BEFORE_PUBLISH_EVENT,
  BEFORE_SAVE_EVENT,
  SAVE_OUTCOME_EVENT,
  type SaveOutcomeDetail,
} from './published-at-events'
import styles from './published-at-field.module.css'

type Baseline = {
  value: string
  precision: DatePrecision
  pair: StoredPublishedAt
}

const DATE_TOKEN_RE = /(\d{4}(?:-\d{2}){0,2})/g

function renderWithNoWrapDates(text: string) {
  if (!text) return null
  return text.split(DATE_TOKEN_RE).map((part, index) =>
    index % 2 === 1 ? <span key={index} className={styles.nowrap}>{part}</span> : part,
  )
}

function makeBaseline(publishedAt: unknown, publishedAtPrecision: unknown): Baseline {
  const rawDate = typeof publishedAt === 'string' && publishedAt ? publishedAt : null
  const rawPrecision: DatePrecision | null = isDatePrecision(publishedAtPrecision) ? publishedAtPrecision : null
  return {
    value: shownPublishedAt(rawDate, rawPrecision),
    precision: rawPrecision ?? 'day',
    pair: { publishedAt: rawDate, publishedAtPrecision: rawPrecision },
  }
}

function siblingPrecisionPath(path: string): string {
  return path.includes('.') ? path.replace(/[^.]+$/, 'publishedAtPrecision') : 'publishedAtPrecision'
}

export function PublishedAtField({ path, readOnly }: DateFieldClientProps) {
  const precisionPath = siblingPrecisionPath(path)
  const dateField = useField<string | null>({ path })
  const precisionField = useField<DatePrecision | null>({ path: precisionPath })
  const { hasSavePermission, id } = useDocumentInfo()
  const isModified = useFormModified()
  const { i18n } = useTranslation()
  const ui = i18n.language === 'zh' ? 'zh' : 'en'
  const t = copyForUi(ui)

  const isReadOnly = Boolean(readOnly || hasSavePermission === false)
  const isProcessing = Boolean(dateField.formProcessing)

  const uid = useId()
  const inputId = `field-${path.replace(/\./g, '__')}`
  const radioName = `publishedAtPrecision-${uid}`
  const errorId = `pa-error-${uid}`
  const noteId = `pa-note-${uid}`
  const hintId = `pa-hint-${uid}`

  const hostRef = useRef<HTMLDivElement>(null)
  const fieldsetRef = useRef<HTMLFieldSetElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const isPressingRef = useRef(false)

  // Initial state reads saved values WITHOUT calling setValue (HARD REQ §7.6).
  const initialDate = dateField.initialValue ?? dateField.value ?? null
  const initialPrecision = precisionField.initialValue ?? precisionField.value ?? null
  const initialKey = `${String(id ?? '')}|${String(dateField.initialValue ?? '')}|${String(precisionField.initialValue ?? '')}`

  const [prevDocId, setPrevDocId] = useState(id)
  const [prevInitialKey, setPrevInitialKey] = useState(initialKey)
  const [baseline, setBaseline] = useState<Baseline>(() => makeBaseline(initialDate, initialPrecision))
  const [inputValue, setInputValue] = useState<string>(() => makeBaseline(initialDate, initialPrecision).value)
  const [precision, setPrecision] = useState<DatePrecision>(() => makeBaseline(initialDate, initialPrecision).precision)
  const [typed, setTyped] = useState<string>('')
  const [showError, setShowError] = useState<boolean>(false)
  const [hasFailure, setHasFailure] = useState<boolean>(false)
  const [isTyping, setIsTyping] = useState<boolean>(false)

  // Sync baseline when navigating to another record or after a full form reset (e.g. RevertToPublished).
  // Ignore partial initialValue updates from SaveDraftKeepingChanges (overrideLocalChanges: false),
  // where only one of the two fields accepts server initialValue while onSaveOutcome updates baseline authoritatively.
  if (prevInitialKey !== initialKey) {
    setPrevInitialKey(initialKey)
    const isGenuineReset =
      !isModified
      && (dateField.value ?? null) === (dateField.initialValue ?? null)
      && (precisionField.value ?? null) === (precisionField.initialValue ?? null)
    if (prevDocId !== id || isGenuineReset) {
      setPrevDocId(id)
      const next = makeBaseline(dateField.initialValue, precisionField.initialValue)
      setBaseline(next)
      setInputValue(next.value)
      setPrecision(next.precision)
      setTyped('')
      setShowError(false)
      setHasFailure(false)
      setIsTyping(false)
    }
  }

  const fuller = useCallback((date: string, knownTyped: string, baseValue: string): string => {
    return [knownTyped, baseValue].find((known) => known.length > date.length && known.startsWith(date)) ?? date
  }, [])

  const computePair = useCallback((rawInput: string, nextPrecision: DatePrecision, base: Baseline, lang: string): StoredPublishedAt => {
    const normalized = normalizeDateInput(rawInput)
    if (normalized === base.value && (nextPrecision === base.precision || !normalized)) {
      return base.pair
    }
    return storedPublishedAt(normalized, nextPrecision, lang)
  }, [])

  const syncToForm = useCallback((rawInput: string, nextPrecision: DatePrecision, base: Baseline, lang: string) => {
    const nextPair = computePair(rawInput, nextPrecision, base, lang)
    if (dateField.value !== nextPair.publishedAt) {
      dateField.setValue(nextPair.publishedAt)
    }
    if (precisionField.value !== nextPair.publishedAtPrecision) {
      precisionField.setValue(nextPair.publishedAtPrecision)
    }
  }, [computePair, dateField, precisionField])

  const commit = useCallback((): string => {
    const normalized = normalizeDateInput(inputValue)
    const nextError = dateError(normalized, precision, ui)
    const nextTyped = realDate(normalized) && fuller(normalized, typed, baseline.value) === normalized ? normalized : typed

    setIsTyping(false)
    setInputValue(normalized)
    setShowError(Boolean(nextError))
    if (nextTyped !== typed) setTyped(nextTyped)
    syncToForm(normalized, precision, baseline, ui)
    return nextError
  }, [baseline, fuller, inputValue, precision, syncToForm, typed, ui])

  // Pointer/click tracking across Chromium, Firefox, and WebKit (Safari does not focus radio buttons on click).
  useEffect(() => {
    if (isReadOnly) return
    const handleDocumentClick = (event: MouseEvent) => {
      if (!isPressingRef.current) return
      isPressingRef.current = false
      const fieldset = fieldsetRef.current
      if (!fieldset) return
      const target = event.target as Node | null
      const active = document.activeElement
      if (!fieldset.contains(target) && !fieldset.contains(active)) {
        commit()
      }
    }
    const handlePointerCancel = () => {
      isPressingRef.current = false
    }
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('pointercancel', handlePointerCancel)
    return () => {
      document.removeEventListener('click', handleDocumentClick)
      document.removeEventListener('pointercancel', handlePointerCancel)
    }
  }, [commit, isReadOnly])

  // Wire SaveDraftKeepingChanges (State 12/13/reset) and PublishPair (State 22 invalid guard) on the enclosing <form>.
  useEffect(() => {
    if (isReadOnly) return
    const form = hostRef.current?.closest('form')
    if (!form) return

    const onBeforeSave = () => {
      commit()
    }

    const onBeforePublish = (event: Event) => {
      const nextError = commit()
      if (nextError) {
        event.preventDefault()
        const target = fieldsetRef.current ?? inputRef.current
        if (target) scrollToField(target, inputRef.current)
      }
    }

    const onSaveOutcome = (event: Event) => {
      const detail = (event as CustomEvent<SaveOutcomeDetail>).detail
      const normalized = normalizeDateInput(inputValue)
      if (detail?.ok) {
        const savedPair = computePair(normalized, precision, baseline, ui)
        setBaseline({
          value: normalized,
          precision,
          pair: savedPair,
        })
        setInputValue(normalized)
        setTyped('')
        setHasFailure(false)
        setShowError(false)
        setIsTyping(false)
        return
      }
      const nextError = dateError(normalized, precision, ui)
      if (nextError || dateField.valid === false) {
        setShowError(true)
        setHasFailure(false)
      } else {
        setHasFailure(true)
      }
    }

    form.addEventListener(BEFORE_SAVE_EVENT, onBeforeSave)
    form.addEventListener(BEFORE_PUBLISH_EVENT, onBeforePublish)
    form.addEventListener(SAVE_OUTCOME_EVENT, onSaveOutcome)
    return () => {
      form.removeEventListener(BEFORE_SAVE_EVENT, onBeforeSave)
      form.removeEventListener(BEFORE_PUBLISH_EVENT, onBeforePublish)
      form.removeEventListener(SAVE_OUTCOME_EVENT, onSaveOutcome)
    }
  }, [baseline, commit, computePair, dateField.valid, inputValue, isReadOnly, precision, ui])

  if (isReadOnly) {
    const readOnlyValue = formatReadOnlyPublishedAt(dateField.value ?? dateField.initialValue, precisionField.value ?? precisionField.initialValue, ui)
    return (
      <div className={`field-type text read-only ${styles.host}`}>
        <label className="field-label" htmlFor={inputId}>{t.label}</label>
        <input
          id={inputId}
          type="text"
          disabled
          readOnly
          value={readOnlyValue}
          className={styles.readonlyInput}
        />
      </div>
    )
  }

  const normalized = normalizeDateInput(inputValue)
  const currentDateError = dateError(normalized, precision, ui)
  const serverFieldError = dateField.valid === false && typeof dateField.errorMessage === 'string' ? dateField.errorMessage : ''
  const error = showError ? (currentDateError || serverFieldError) : ''
  const failure = hasFailure && !error ? t.failed : ''
  const isValid = Boolean(normalized) && !currentDateError
  const canRestore = !normalized && Boolean(baseline.value)

  const note = (() => {
    if (failure) return failure
    if (error || isTyping) return ''
    if (!normalized) return baseline.value ? t.cleared(baseline.value) : ''
    if (!isValid) {
      if (realDate(normalized) && normalized.length < datePrecisionLengths[precision]) {
        return precision === 'month' ? t.fill.month : t.fill.day
      }
      return ''
    }
    if (baseline.value.length > normalized.length && baseline.value.startsWith(normalized)) {
      return t.cut(normalized, baseline.value)
    }
    if (precision === 'day' && normalized.endsWith('-01-01')) {
      return t.jan1(normalized)
    }
    return ''
  })()

  const hint = (() => {
    if (failure || (isValid && note === t.jan1(normalized))) return ''
    if (!normalized) return `${t.eg[precision]}${ui === 'zh' ? '。' : '. '}${t.empty}`
    if (isValid) return t.shows(normalized)
    return t.eg[precision]
  })()

  const handleInputChange = (raw: string) => {
    setInputValue(raw)
    setIsTyping(true)
    setHasFailure(false)
    if (showError && !dateError(normalizeDateInput(raw), precision, ui)) {
      setShowError(false)
    }
    syncToForm(raw, precision, baseline, ui)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      commit()
    }
  }

  const handleFocusOut = (event: FocusEvent<HTMLFieldSetElement>) => {
    if (isPressingRef.current) return
    const related = event.relatedTarget as Node | null
    if (fieldsetRef.current?.contains(related)) return
    commit()
  }

  const handlePrecisionChange = (nextPrecision: DatePrecision) => {
    const currentDate = normalizeDateInput(inputValue)
    const nextTyped = realDate(currentDate) && fuller(currentDate, typed, baseline.value) === currentDate ? currentDate : typed
    if (nextTyped !== typed) setTyped(nextTyped)

    const nextInput = realDate(currentDate)
      ? fuller(currentDate, nextTyped, baseline.value).slice(0, datePrecisionLengths[nextPrecision])
      : inputValue
    // Missing parts when refining (e.g. year -> day) are a request, not an error, until blur or save.
    const nextError = realDate(currentDate) ? '' : dateError(currentDate, nextPrecision, ui)

    setPrecision(nextPrecision)
    setInputValue(nextInput)
    setHasFailure(false)
    setIsTyping(false)
    setShowError(Boolean(nextError))
    syncToForm(nextInput, nextPrecision, baseline, ui)
  }

  const handleClearOrRestore = () => {
    let nextInput: string
    let nextPrecision: DatePrecision
    if (!normalized && baseline.value) {
      nextInput = baseline.value
      nextPrecision = baseline.precision
    } else {
      if (realDate(normalized) && fuller(normalized, typed, baseline.value) === normalized) {
        setTyped(normalized)
      }
      nextInput = ''
      nextPrecision = precision
    }
    setInputValue(nextInput)
    setPrecision(nextPrecision)
    setShowError(false)
    setHasFailure(false)
    setIsTyping(false)
    syncToForm(nextInput, nextPrecision, baseline, ui)
    inputRef.current?.focus()
  }

  return (
    <div ref={hostRef} className={styles.host} data-published-at-field>
      <fieldset
        ref={fieldsetRef}
        className={styles.fieldset}
        disabled={isProcessing}
        onPointerDown={() => { isPressingRef.current = true }}
        onBlur={handleFocusOut}
      >
        <legend>
          <span>{t.label}</span>
          <small>{t.shared}</small>
        </legend>

        <div className={styles.row}>
          <div className={styles.precision} role="radiogroup" aria-label={t.precision}>
            {PUBLISHED_AT_PRECISIONS.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name={radioName}
                  value={option}
                  checked={precision === option}
                  onChange={() => handlePrecisionChange(option)}
                />
                {t[option]}
              </label>
            ))}
          </div>

          <div className={`${styles.value} field-type text`}>
            <label className={styles.sr} htmlFor={inputId}>{t.label}</label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className={styles.input}
              placeholder={PUBLISHED_AT_PLACEHOLDERS[precision]}
              value={inputValue}
              aria-invalid={Boolean(error)}
              aria-describedby={`${errorId} ${noteId} ${hintId}`}
              onChange={(event) => handleInputChange(event.target.value)}
              onKeyDown={handleKeyDown}
            />
            <button
              type="button"
              className={styles.clear}
              hidden={!normalized && !canRestore}
              aria-label={`${canRestore ? t.undo : t.clear}${ui === 'zh' ? '' : ' '}${t.label}`}
              onClick={handleClearOrRestore}
            >
              {canRestore ? t.undo : t.clear}
            </button>
          </div>
        </div>

        <p className={styles.error} id={errorId} role="alert" aria-live="assertive">{renderWithNoWrapDates(error)}</p>
        <p className={styles.note} id={noteId} aria-live="polite">{renderWithNoWrapDates(note)}</p>
        <p id={hintId}>{renderWithNoWrapDates(hint)}</p>
      </fieldset>
    </div>
  )
}

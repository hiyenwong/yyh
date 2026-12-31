'use client'

export const BEFORE_SAVE_EVENT = 'yyh:before-save'
export const BEFORE_PUBLISH_EVENT = 'yyh:before-publish'
export const SAVE_OUTCOME_EVENT = 'yyh:save-outcome'

export type SaveOutcomeDetail = {
  ok: boolean
}

export function dispatchBeforeSave(form: HTMLFormElement | null | undefined): void {
  form?.dispatchEvent(new CustomEvent(BEFORE_SAVE_EVENT))
}

// Returns true when all listeners allow publishing to proceed; false when blocked (State 22).
export function dispatchBeforePublish(form: HTMLFormElement | null | undefined): boolean {
  if (!form) return true
  return form.dispatchEvent(new CustomEvent(BEFORE_PUBLISH_EVENT, { cancelable: true }))
}

export function dispatchSaveOutcome(form: HTMLFormElement | null | undefined, ok: boolean): void {
  form?.dispatchEvent(new CustomEvent<SaveOutcomeDetail>(SAVE_OUTCOME_EVENT, { detail: { ok } }))
}

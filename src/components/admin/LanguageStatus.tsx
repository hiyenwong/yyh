'use client'

import { toast, useTranslation } from '@payloadcms/ui'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { adminMessage } from '../../i18n/admin'
import { pairName } from '../../fields/pair-name'
import { otherLanguage, type Language, type LanguageStatus as Status } from '../../lib/content/languages'
import { scrollToField } from './narrow-bar'
import styles from './language-status.module.css'
import { useLanguageStatus } from './useLanguageStatus'

export function languageName(ui: string, language: Language): string {
  return language === 'zh' ? adminMessage(ui, 'Chinese', '中文') : adminMessage(ui, 'English', '英文')
}

export function describe(ui: string, { isPublished, hasChanges, missing }: Status['languages'][Language]): string {
  const state = isPublished
    ? hasChanges ? adminMessage(ui, 'published, newer draft', '已发布，有新草稿') : adminMessage(ui, 'published', '已发布')
    : adminMessage(ui, 'not published', '未发布')
  if (!missing.length) return state
  const names = missing.map(({ label }) => adminMessage(ui, label.en, label.zh))
  return adminMessage(ui, `${state}, needs ${names.join(', ')}`, `${state}，缺${names.join('、')}`)
}

const hostAttribute = 'data-language-status-host'

// The bar sits at the top of the fields of the form this component belongs to, so its two columns line up with
// the two columns below. A drawer over a page has a form of its own, so each form gets its own place.
function useFieldsHost(marker: RefObject<HTMLElement | null>): { host: HTMLElement | null; form: HTMLFormElement | null } {
  const [found, setFound] = useState<{ host: HTMLElement | null; form: HTMLFormElement | null }>({ host: null, form: null })
  useEffect(() => {
    const form = marker.current?.closest('form') ?? null
    const find = () => {
      const fields = form?.querySelector('.document-fields__main > .gutter')
      if (!form || !fields) { setFound((current) => current.host ? { host: null, form } : current); return }
      let element = form.querySelector<HTMLElement>(`[${hostAttribute}]`)
      if (!element) {
        element = document.createElement('div')
        element.setAttribute(hostAttribute, '')
        element.className = styles.host
        fields.insertBefore(element, fields.firstChild)
      }
      const host = element
      setFound((current) => current.host === host ? current : { host, form })
    }
    find()
    const observer = new MutationObserver(find)
    observer.observe(form ?? document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [marker])
  return found
}

export function LanguageStatus() {
  const marker = useRef<HTMLSpanElement>(null)
  const { host, form } = useFieldsHost(marker)
  const { i18n: { language: ui } } = useTranslation()
  const { status, hasFailed, base, load } = useLanguageStatus()
  const [isConfirming, setIsConfirming] = useState(false)

  // The marker tells where in the page this component sits, so that it finds the form it belongs to.
  const anchor = <span ref={marker} hidden />
  if (hasFailed) return <>{anchor}<p className={`${styles.review} yyh-review`}>{adminMessage(ui, 'The language status could not be loaded. Reload the page.', '无法读取两种语言的状态，请刷新页面。')}</p></>
  if (!status) return anchor

  const confirmTranslation = async () => {
    setIsConfirming(true)
    try {
      const response = await fetch(`${base}/translation-reviewed`, { method: 'POST', credentials: 'include' })
      if (!response.ok) throw new Error(`Translation review returned ${response.status}`)
      await load()
    } catch (error) {
      console.error(error)
      toast.error(adminMessage(ui, 'The change could not be saved. Try again.', '没有保存成功，请重试。'))
    } finally {
      setIsConfirming(false)
    }
  }
  const translation = otherLanguage(status.baseLocale)
  const translationName = languageName(ui, translation)
  const jump = (language: Language, path: string) => {
    const id = (name: string) => `field-${name.replace(/\./g, '__')}`
    const parts = path.split('.')
    const copy = [...parts.slice(0, -1), pairName(parts.at(-1) ?? '')].join('.')
    // Chinese is the form's own text; English is the copy beside it, when the field has one.
    // A rich text editor has no id of its own: it is the side of the row that belongs to the field.
    const side = form?.querySelector(`.language-pair--of-${CSS.escape(parts.at(-1) ?? '')} .row__fields`)?.children[language === 'en' ? 1 : 0] as HTMLElement | undefined
    const byId = (name: string) => form?.querySelector<HTMLElement>(`#${CSS.escape(name)}`)
    const target = (language === 'en' && byId(id(copy))) || byId(id(path)) || side
    if (!target) return
    // A field of pictures has no text input: its first usable button takes the focus.
    const usable = 'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], button:not([disabled])'
    const input = target.matches('input, textarea, [contenteditable]') ? target : target.querySelector<HTMLElement>(usable)
    scrollToField(target, input)
  }

  const bar = <div className={styles.status} role="group" aria-label={adminMessage(ui, 'Language status', '语言状态')}>
    {(['zh', 'en'] as const).map((language) => {
      const state = status.languages[language]
      const role = language === status.baseLocale ? adminMessage(ui, 'original', '原文') : adminMessage(ui, 'translation', '译文')
      return <div key={language} className={styles.cell} data-published={state.isPublished || undefined}>
        <p className={styles.line}>
          <strong>{languageName(ui, language)}</strong> <span className={styles.role}>{role}</span>{' '}
          <span className={styles.state}>{describe(ui, { ...state, missing: [] })}</span>
        </p>
        {state.missing.length > 0 && <p className={styles.line}>
          {adminMessage(ui, 'Needs', '缺')}{' '}
          {state.missing.map(({ path, label }) => <button key={path} type="button" className={styles.link} onClick={() => jump(language, path)}>
            {adminMessage(ui, label.en, label.zh)}
          </button>)}
        </p>}
        {language === translation && status.needsReview && <p className={`${styles.review} yyh-review`}>
          {adminMessage(ui, `${translationName} needs review: the original has changed.`, `${translationName}待复核：原文已修改。`)}{' '}
          <button type="button" onClick={confirmTranslation} disabled={isConfirming}>{adminMessage(ui, 'Translation is still valid', '译文仍有效')}</button>
        </p>}
      </div>
    })}
  </div>
  return <>{anchor}{host ? createPortal(bar, host) : null}</>
}

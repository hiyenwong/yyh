'use client'

import {
  ConfirmationModal, FormSubmit, toast, useConfig, useDocumentInfo, useForm, useFormModified, useModal, useTranslation,
} from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { languages, otherLanguage, type Language, type LanguageStatus } from '../../lib/content/languages'
import { describe, languageName } from './LanguageStatus'
import styles from './language-status.module.css'
import { statusChanged, useLanguageStatus } from './useLanguageStatus'

type Choice = Record<Language, boolean>
const none: Choice = { zh: false, en: false }

// The language a person may publish: one that has what it needs, unless they just wrote it.
function canChoose(status: LanguageStatus | undefined, language: Language, isModified: boolean): boolean {
  const saved = status?.languages[language]
  return Boolean(saved) && (isModified || !saved?.missing.length)
}

// A language that is public and has new text is chosen at the start. One that was never public is the editor's call.
function firstChoice(status: LanguageStatus | undefined, isModified: boolean): Choice {
  const chosen = (language: Language) => Boolean(status?.languages[language].isPublished && (isModified || status.languages[language].hasChanges))
  return { zh: chosen('zh'), en: chosen('en') }
}

function labelFor(ui: string, choice: Choice): string {
  const names = languages.filter((language) => choice[language]).sort().reverse().map((language) => languageName(ui, language))
  if (!names.length) return adminMessage(ui, 'Publish', '发布')
  return adminMessage(ui, `Publish ${names.join(' and ')}`, `发布${names.join('和')}`)
}

// Saves the draft of both languages, then publishes the chosen ones, the original language first.
export function PublishPair() {
  const { config: { routes } } = useConfig()
  const {
    collectionSlug, hasPublishPermission, id, incrementVersionCount, setHasPublishedDoc, setUnpublishedVersionCount, uploadStatus,
  } = useDocumentInfo()
  const { submit } = useForm()
  const isModified = useFormModified()
  const { openModal } = useModal()
  const { i18n } = useTranslation()
  const ui = i18n.language
  const { load, status } = useLanguageStatus()
  const [choice, setChoice] = useState<Choice>(none)
  if (!collectionSlug || !hasPublishPermission) return null

  const modalSlug = `publish-pair-${id ?? 'new'}`
  const canOpen = Boolean(id) && uploadStatus !== 'uploading'
  const label = adminMessage(ui, 'Publish…', '发布…')

  const ask = async () => {
    try {
      const current = await load()
      setChoice(firstChoice(current, isModified))
      openModal(modalSlug)
    } catch (error) {
      console.error(error)
      toast.error(adminMessage(ui, 'The publication status could not be loaded. Try again.', '无法读取发布状态，请重试。'))
    }
  }

  const url = (query: Record<string, string>) =>
    formatAdminURL({ apiRoute: routes.api, path: `/${collectionSlug}/${id}?${new URLSearchParams({ depth: '0', 'fallback-locale': 'null', ...query })}` })

  const publishOne = async (language: Language) => {
    const response = await fetch(url({ locale: language, publishSpecificLocale: language }), {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ _status: 'published' }),
    })
    if (response.ok) return undefined
    const body: { errors?: { message?: string; data?: { errors?: { message: string }[] } }[] } = await response.json().catch(() => ({}))
    return body.errors?.flatMap((error) => error.data?.errors?.map(({ message }) => message) ?? [error.message ?? '']).filter(Boolean).join(' ')
      || adminMessage(ui, 'It could not be published.', '没有发布成功。')
  }

  const publish = async () => {
    const chosen = languages.filter((language) => choice[language])
    if (!chosen.length) {
      toast.error(adminMessage(ui, 'Choose a language to publish.', '请先勾选要发布的语言。'))
      return
    }
    if (isModified) {
      const saved = await submit({ action: url({ locale: 'zh', draft: 'true', autosave: 'false' }), method: 'PATCH', overrides: { _status: 'draft' } })
      if (!saved?.res.ok) return
    }
    const original = status?.baseLocale ?? 'zh'
    const ordered = [...chosen].sort((left) => left === original ? -1 : 1)
    const done: Language[] = []
    for (const language of ordered) {
      const problem = await publishOne(language)
      if (problem) {
        const published = done.length ? done.map((name) => languageName(ui, name)).join(' ') : adminMessage(ui, 'none', '无')
        toast.error(adminMessage(ui, `${languageName(ui, language)} was not published: ${problem} Published: ${published}.`, `${languageName(ui, language)}没有发布：${problem}已发布：${published}。`))
        break
      }
      done.push(language)
    }
    // Tells the language bar, which reads the status again after each of these changes.
    if (done.length) {
      setHasPublishedDoc(true)
      setUnpublishedVersionCount(0)
      incrementVersionCount()
    }
    await load()
    window.dispatchEvent(new Event(statusChanged))
    if (done.length) toast.success(adminMessage(ui, `Published ${done.map((language) => languageName(ui, language)).join(' and ')}.`, `已发布${done.map((language) => languageName(ui, language)).join('和')}。`))
  }

  return <>
    <FormSubmit buttonId="action-save" type="button" size="medium" disabled={!canOpen} onClick={ask}>{label}</FormSubmit>
    <ConfirmationModal
      modalSlug={modalSlug} heading={adminMessage(ui, 'Publish', '发布')} confirmLabel={labelFor(ui, choice)} onConfirm={publish}
      confirmingLabel={adminMessage(ui, 'Publishing…', '正在发布…')} cancelLabel={adminMessage(ui, 'Cancel', '取消')}
      body={<fieldset className={styles.confirm}>
        <legend>{adminMessage(ui, 'Languages to publish. Text of a language that is not chosen stays a draft.', '选择要发布的语言。未勾选语言的新文字保存为草稿，不公开。')}</legend>
        {(['zh', 'en'] as const).map((language) => {
          const saved = status?.languages[language]
          const isOpen = canChoose(status, language, isModified)
          return <label key={language} className={styles.choice}>
            <input
              type="checkbox" name={`publish-${language}`} checked={choice[language] && isOpen} disabled={!isOpen}
              onChange={(event) => setChoice({ ...choice, [language]: event.target.checked })}
            />
            <strong>{languageName(ui, language)}</strong>
            {status && <span> {language === status.baseLocale ? adminMessage(ui, 'original', '原文') : adminMessage(ui, 'translation', '译文')}{saved && ` · ${describe(ui, saved)}`}</span>}
          </label>
        })}
        {status && !status.languages[otherLanguage(status.baseLocale)].isPublished && <p>{adminMessage(ui, 'A language that was never public stays hidden unless you choose it.', '从未公开过的语言，不勾选就不会公开。')}</p>}
      </fieldset>}
    />
  </>
}

'use client'

import {
  ConfirmationModal, FormSubmit, toast, useConfig, useDocumentInfo, useForm, useFormModified, useModal, useTranslation,
} from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useRef, useState, type MouseEvent } from 'react'
import { adminMessage } from '../../i18n/admin'
import { languages, otherLanguage, type Language, type LanguageStatus } from '../../lib/content/languages'
import { describe, languageName } from './LanguageStatus'
import { PublishChangedNotice } from './PublishChangedNotice'
import { SharedChanges } from './SharedChanges'
import { dispatchBeforePublish, dispatchSaveOutcome } from './published-at-events'
import styles from './language-status.module.css'
import { lostNotice, progressNotice, type Action, type Progress } from './publish-text'
import { requestStatus, type Outcome } from './publish-requests'
import { statusChanged, useLanguageStatus } from './useLanguageStatus'
import { useSeenTime } from './useSeenTime'
import { useRetrySubmit } from './useRetrySubmit'

type Choice = Record<Language, boolean>
// Clicks this soon after the take-down question appears are ignored.
const CONFIRM_DELAY_MS = 500
const none: Choice = { zh: false, en: false }

// The language a person may publish: one that has what it needs, unless they just wrote it.
function canChoose(status: LanguageStatus | undefined, language: Language): boolean {
  const saved = status?.languages[language]
  return Boolean(saved) && !saved?.missing.length
}

// A language that is public and has new text is chosen at the start. One that was never public is the editor's call.
// The status is read after the form was saved, so it knows which language has new text.
function firstChoice(status: LanguageStatus | undefined): Choice {
  const chosen = (language: Language) => Boolean(status?.languages[language].isPublished && status.languages[language].hasChanges && !status.languages[language].missing.length)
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
  const { formRef, setModified } = useForm()
  const submit = useRetrySubmit()
  const isModified = useFormModified()
  const { closeModal, openModal } = useModal()
  const { i18n } = useTranslation()
  const ui = i18n.language
  const { load, status } = useLanguageStatus()
  const seen = useSeenTime()
  const [choice, setChoice] = useState<Choice>(none)
  const [takingDown, setTakingDown] = useState<Language>()
  const confirmShownAt = useRef(0)
  const [wasSaved, setWasSaved] = useState(false)
  const [changed, setChanged] = useState<{ action: Action; hasUnsaved: boolean; progress?: Progress }>({ action: 'publish', hasUnsaved: false })
  if (!collectionSlug || !hasPublishPermission) return null

  const modalSlug = `publish-pair-${id ?? 'new'}`
  const changedSlug = `publish-changed-${id ?? 'new'}`
  const canOpen = Boolean(id) && uploadStatus !== 'uploading'
  const label = adminMessage(ui, 'Publish…', '发布…')

  const url = (query: Record<string, string>) =>
    formatAdminURL({ apiRoute: routes.api, path: `/${collectionSlug}/${id}?${new URLSearchParams({ depth: '0', 'fallback-locale': 'null', ...query })}` })

  // Someone else saved a draft after this page was opened: nothing is saved or published from here.
  const stopForChange = (action: Action, progress?: Progress) => {
    setChanged({ action, hasUnsaved: isModified, progress })
    closeModal(modalSlug)
    openModal(changedSlug)
  }

  // Reads the status again. Returns false after stopping, when the draft is newer than the page.
  const isCurrent = async (action: Action): Promise<LanguageStatus | undefined> => {
    const current = await load()
    if (seen.hasChanged(current)) { stopForChange(action); return undefined }
    return current
  }

  const ask = async () => {
    setTakingDown(undefined)
    // HIY-53 State 22: block opening the publish dialog and focus the invalid date field before any network call.
    if (!dispatchBeforePublish(formRef.current)) return
    try {
      // The check comes first: saving would put this page's text over the newer draft.
      if (!await isCurrent('publish')) return
      // Unsaved text is saved as a draft first, so the choices below follow what the server holds.
      setWasSaved(isModified)
      if (isModified) {
        const saved = await submit({ action: url({ locale: 'zh', draft: 'true', autosave: 'false' }), method: 'PATCH', overrides: { _status: 'draft' } })
        dispatchSaveOutcome(formRef.current, Boolean(saved?.res.ok))
        if (!saved?.res.ok) return
      }
      setChoice(firstChoice(await load()))
      openModal(modalSlug)
    } catch (error) {
      console.error(error)
      toast.error(adminMessage(ui, 'The publication status could not be loaded. Try again.', '无法读取发布状态，请重试。'))
    }
  }

  const publishOne = (language: Language): Promise<Outcome> =>
    requestStatus(url({ locale: language, publishSpecificLocale: language }), 'published', adminMessage(ui, 'It could not be published.', '没有发布成功。'))

  // Reads the status again after a request, and tells the language bar. A page that is offline keeps what it has.
  const refresh = async (): Promise<LanguageStatus | undefined> => {
    try {
      const current = await load()
      window.dispatchEvent(new Event(statusChanged))
      return current
    } catch (error) {
      console.error(error)
      return undefined
    }
  }

  // The page has seen what its own request left only if the draft now is the one that request answered with.
  // A later draft was saved by someone else in the meantime, so it stays new to this page.
  const accept = async (outcome: Outcome): Promise<{ current?: LanguageStatus; isOwn: boolean }> => {
    const current = await refresh()
    const isOwn = outcome.kind === 'done' && Boolean(outcome.updatedAt) && current?.updatedAt === outcome.updatedAt
    if (isOwn) seen.remember(current)
    return { current, isOwn }
  }

  const confirmLabel = (language: Language) => adminMessage(ui, `Confirm: take down ${languageName(ui, language)}`, `确认下线${languageName(ui, language)}`)

  const askTakeDown = (event: MouseEvent, language: Language) => {
    confirmShownAt.current = event.timeStamp
    setTakingDown(language)
  }

  // A click that is part of a double click, or that comes right after the question appeared, is the same gesture that opened it.
  const confirmTakeDown = (event: MouseEvent, language: Language) => {
    if (event.detail > 1 || event.timeStamp - confirmShownAt.current < CONFIRM_DELAY_MS) return
    void takeDown(language)
  }

  // Takes one language off the site. Its draft stays, and the other language is untouched.
  const takeDown = async (language: Language) => {
    setTakingDown(undefined)
    const name = languageName(ui, language)
    try {
      if (!await isCurrent('take-down')) return
    } catch (error) {
      console.error(error)
      toast.error(adminMessage(ui, 'The publication status could not be loaded. Try again.', '无法读取发布状态，请重试。'))
      return
    }
    const outcome = await requestStatus(url({ locale: language }), 'draft', '')
    if (outcome.kind !== 'done') {
      toast.error(outcome.kind === 'lost'
        ? `${name}${adminMessage(ui, ': ', '：')}${lostNotice(ui, 'take-down')}`
        : adminMessage(ui, `${name} could not be taken down. Try again.`, `${name}没有下线成功，请重试。`))
      // The server may have done it, so the status is read again. The time is not taken over.
      if (outcome.kind === 'lost') await refresh()
      return
    }
    incrementVersionCount()
    const { current } = await accept(outcome)
    setChoice(firstChoice(current))
    toast.success(adminMessage(ui, `${name} is no longer public.`, `${name}已下线，不再公开。`))
  }

  const publish = async () => {
    const chosen = languages.filter((language) => choice[language])
    if (!chosen.length) {
      toast.error(adminMessage(ui, 'Choose a language to publish.', '请先勾选要发布的语言。'))
      return
    }
    // The page may have been open for a while, and someone else can save while the dialog is.
    try {
      if (!await isCurrent('publish')) return
    } catch (error) {
      console.error(error)
      toast.error(adminMessage(ui, 'The publication status could not be loaded. Try again.', '无法读取发布状态，请重试。'))
      return
    }
    const original = status?.baseLocale ?? 'zh'
    const ordered = [...chosen].sort((left) => left === original ? -1 : 1)
    const done: Language[] = []
    // The message of a failure already says what was published, so a success message would only cover it.
    let hasFailed = false
    for (const [index, language] of ordered.entries()) {
      const outcome = await publishOne(language)
      if (outcome.kind !== 'done') {
        setModified(true)
        hasFailed = true
        const published = done.length ? done.map((name) => languageName(ui, name)).join(' ') : adminMessage(ui, 'none', '无')
        const name = languageName(ui, language)
        toast.error(outcome.kind === 'lost'
          ? adminMessage(ui, `${name}: ${lostNotice(ui, 'publish')} Published: ${published}.`, `${name}：${lostNotice(ui, 'publish')}已发布：${published}。`)
          : adminMessage(ui, `${name} was not published: ${outcome.problem} Published: ${published}.`, `${name}没有发布：${outcome.problem}已发布：${published}。`))
        await refresh()
        break
      }
      done.push(language)
      setHasPublishedDoc(true)
      setUnpublishedVersionCount(0)
      incrementVersionCount()
      const { current, isOwn } = await accept(outcome)
      const isUnreadable = current === undefined
      // Someone saved a draft since this request: the next language would publish text this page has not seen.
      if (!isOwn && index < ordered.length - 1) {
        hasFailed = true
        const progress: Progress = { published: done.map((name) => languageName(ui, name)), notPublished: ordered.slice(index + 1).map((name) => languageName(ui, name)) }
        // A status that could not be read says nothing about someone else, so it is not called a change.
        if (isUnreadable) toast.error(`${adminMessage(ui, 'The publication status could not be loaded. Try again.', '无法读取发布状态，请重试。')} ${progressNotice(ui, progress)}`)
        else stopForChange('publish', progress)
        break
      }
    }
    if (done.length && !hasFailed) toast.success(adminMessage(ui, `Published ${done.map((language) => languageName(ui, language)).join(' and ')}.`, `已发布${done.map((language) => languageName(ui, language)).join('和')}。`))
  }

  return <>
    <FormSubmit buttonId="action-save" type="button" size="medium" disabled={!canOpen} onClick={ask}>{label}</FormSubmit>
    <PublishChangedNotice slug={changedSlug} ui={ui} action={changed.action} hasUnsaved={changed.hasUnsaved} progress={changed.progress} />
    <ConfirmationModal
      modalSlug={modalSlug} heading={adminMessage(ui, 'Publish', '发布')} confirmLabel={labelFor(ui, choice)} onConfirm={publish}
      confirmingLabel={adminMessage(ui, 'Publishing…', '正在发布…')} cancelLabel={adminMessage(ui, 'Cancel', '取消')}
      onCancel={() => setTakingDown(undefined)}
      body={<fieldset className={styles.confirm}>
        <legend>{adminMessage(ui, `${wasSaved ? 'Your changes are saved as a draft. ' : ''}Choose the languages to publish; text of a language that is not chosen stays a draft.`, `${wasSaved ? '你的改动已先保存为草稿。' : ''}选择要发布的语言；未勾选语言的新文字保持草稿，不公开。`)}</legend>
        {(['zh', 'en'] as const).map((language) => {
          const saved = status?.languages[language]
          const isOpen = canChoose(status, language)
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
        {status && <SharedChanges ui={ui} status={status} chosen={{ zh: choice.zh && canChoose(status, 'zh'), en: choice.en && canChoose(status, 'en') }} />}
        {status && languages.filter((language) => status.languages[language].isPublished).map((language) => <p key={language} className={styles.choice}>
          {takingDown === language
            // The safe button takes the place of the one that was pressed, with the focus, so a double click or a second Enter keeps the language public.
            ? <>
              <button type="button" autoFocus onClick={() => setTakingDown(undefined)}>{adminMessage(ui, 'Keep it public', '保持公开')}</button>
              <span className={styles.confirmRow}><button type="button" onClick={(event) => confirmTakeDown(event, language)}>{confirmLabel(language)}</button></span>
            </>
            : <>
              <button type="button" onClick={(event) => askTakeDown(event, language)}>{adminMessage(ui, `Take down ${languageName(ui, language)}…`, `下线${languageName(ui, language)}…`)}</button>
              {/* An invisible copy of the confirmation holds its room, so the dialog (centred on the screen) does not move when the question appears. */}
              <span className={`${styles.confirmRow} ${styles.reserved}`} aria-hidden="true"><button type="button" tabIndex={-1}>{confirmLabel(language)}</button></span>
            </>}
        </p>)}
      </fieldset>}
    />
  </>
}

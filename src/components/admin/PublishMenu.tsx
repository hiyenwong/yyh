'use client'

import {
  FormSubmit, PopupList, useConfig, useDocumentInfo, useForm, useFormModified, useLocale, useTranslation,
} from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { adminMessage } from '../../i18n/admin'
import { type Language } from '../../lib/content/languages'
import { englishOf, englishPublishBody, sharedValuesOf, writeUnpublishedMark } from './english-publish'
import { requestStatus } from './publish-requests'
import { showOperationNotice } from './operation-notice'
import { useRetrySubmit } from './useRetrySubmit'

// Payload's publish button, with both languages in its menu. Its own menu names only the language being edited,
// and the page is always edited in Chinese, so English could not be published on its own from there.
// Used by the records with one status for both languages (quotes and the home page).
export function PublishMenu() {
  const { config: { routes: { api } } } = useConfig()
  const {
    collectionSlug, globalSlug, hasPublishPermission, hasPublishedDoc, id, incrementVersionCount, savedDocumentData, setHasPublishedDoc,
    setMostRecentVersionIsAutosaved, setUnpublishedVersionCount, unpublishedVersionCount, uploadStatus,
  } = useDocumentInfo()
  const { getData, setModified } = useForm()
  const submit = useRetrySubmit()
  const isModified = useFormModified()
  const { code } = useLocale()
  const { i18n, t } = useTranslation()
  const ui = i18n.language
  const canPublish = Boolean(hasPublishPermission) && (isModified || unpublishedVersionCount > 0 || !hasPublishedDoc) && uploadStatus !== 'uploading'
  if (!hasPublishPermission) return null

  const address = (query: Record<string, string>) => {
    const path = globalSlug ? `/globals/${globalSlug}` : `/${collectionSlug}${id ? `/${id}` : ''}`
    return formatAdminURL({ apiRoute: api, path: `${path}?${new URLSearchParams({ depth: '0', ...query })}` as `/${string}` })
  }
  const done = () => {
    setUnpublishedVersionCount(0)
    setMostRecentVersionIsAutosaved(false)
    setHasPublishedDoc(true)
  }

  // The answer says whether the other language still has a draft that is not public. Payload gives no setter for the
  // saved data, so the mark that LanguagePair reads is written there, and the count the status reads follows it.
  const markUnpublished = (hasUnpublished: boolean) => {
    writeUnpublishedMark(savedDocumentData, hasUnpublished)
    setUnpublishedVersionCount(hasUnpublished ? 1 : 0)
  }

  const publishAll = async () => {
    if (uploadStatus === 'uploading') return
    if (await submit({ action: address({ locale: code }), overrides: { _status: 'published' } })) done()
  }

  // Chinese is what the form holds, so the form publishes it. English is saved from the form as a draft first,
  // then published by a request that names it alone, which no other text rides on.
  const publishOne = async (language: Language) => {
    if (uploadStatus === 'uploading') return
    if (language === 'zh') {
      if (await submit({ action: address({ locale: language, publishSpecificLocale: language }), overrides: { _status: 'published' } })) done()
      return
    }
    // What the English and shared fields hold now, before anything is saved: the page's own view at click time.
    const formBeforeSave = getData()
    const opened = englishOf(formBeforeSave)
    const sharedAtClick = sharedValuesOf(formBeforeSave)
    // A global is updated with POST, a record of a collection with PATCH; a new record is created with POST.
    const method = globalSlug || !id ? 'POST' : 'PATCH'
    let draftSaved = false
    if (isModified) {
      const saved = await submit({ action: address({ locale: code, draft: 'true', autosave: 'false', 'fallback-locale': 'null' }), method, disableSuccessStatus: true, overrides: { _status: 'draft' } })
      if (!saved?.res.ok) return
      draftSaved = true
    }
    const outcome = await requestStatus(
      address({ locale: language, publishSpecificLocale: language, 'fallback-locale': 'null' }), 'published',
      adminMessage(ui, 'It could not be published.', '没有发布成功。'), method, englishPublishBody(opened, getData(), sharedAtClick),
    )
    if (outcome.kind !== 'done') {
      setModified(true)
      showOperationNotice({
        target: `${collectionSlug ?? globalSlug}/${id ?? 'new'}`,
        kind: draftSaved && outcome.kind === 'refused' && outcome.status === 409 ? 'partial-conflict' : 'error',
        detail: outcome.kind === 'refused' ? outcome.problem : adminMessage(ui, 'It may not have been published. Reload to check.', '不确定是否已发布，请刷新页面确认。'),
      })
      return
    }
    incrementVersionCount()
    done()
    markUnpublished(outcome.hasUnpublished)
    showOperationNotice({ target: `${collectionSlug ?? globalSlug}/${id ?? 'new'}`, kind: 'success' })
  }

  const entry = (language: Language) => language === 'zh'
    ? adminMessage(ui, 'Publish in 简体中文', '发布到简体中文')
    : adminMessage(ui, 'Publish in English', '发布到英文')
  return <FormSubmit
    buttonId="action-save" size="medium" type="button" disabled={!canPublish} enableSubMenu onClick={publishAll}
    SubMenuPopupContent={({ close }: { close: () => void }) => <PopupList.ButtonGroup>
      {(['zh', 'en'] as const).map((language) => <PopupList.Button
        key={language} id={`publish-${language}`} disabled={!canPublish || (!id && !globalSlug && language === 'en')}
        onClick={() => { close(); void publishOne(language) }}
      >{entry(language)}</PopupList.Button>)}
    </PopupList.ButtonGroup>}
  >{t('version:publishChanges')}</FormSubmit>
}

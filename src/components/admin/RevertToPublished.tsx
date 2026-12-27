'use client'

import { Button, ConfirmationModal, toast, useConfig, useDocumentInfo, useForm, useLocale, useModal, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { Fragment, useCallback } from 'react'

// Looks and reads like Payload's own status (3.94.2, elements/Status), including its styles and wording.
// Only what the confirmation does differs: Payload publishes the public text again, which also publishes the
// draft of the other language. This asks the server to put the public text back in the editor and leaves the
// public record, and the drafts in the version history, as they are.
export function RevertToPublished() {
  const {
    collectionSlug, docPermissions, globalSlug, hasPublishedDoc, id, incrementVersionCount, isTrashed,
    setMostRecentVersionIsAutosaved, setUnpublishedVersionCount, unpublishedVersionCount,
  } = useDocumentInfo()
  const { toggleModal } = useModal()
  const { config: { routes: { api } } } = useConfig()
  const { reset: resetForm } = useForm()
  const { code: locale } = useLocale()
  const { i18n, t } = useTranslation()
  const revertModalSlug = `confirm-revert-${id}`

  let statusToRender: 'changed' | 'draft' | 'published' | undefined
  if (unpublishedVersionCount > 0 && hasPublishedDoc) statusToRender = 'changed'
  else if (!hasPublishedDoc) statusToRender = 'draft'
  else if (hasPublishedDoc && unpublishedVersionCount <= 0) statusToRender = 'published'

  const performAction = useCallback(async () => {
    const path: `/${string}` = globalSlug ? `/globals/${globalSlug}/discard-draft` : `/${collectionSlug}/${id}/discard-draft`
    const url = formatAdminURL({ apiRoute: api, path: `${path}?locale=${locale}` as `/${string}` })
    const fail = (message?: string): void => { toast.error(message || t('error:revertingDocument')) }
    try {
      const response = await fetch(url, {
        method: 'POST', credentials: 'include', body: '{}',
        headers: { 'Accept-Language': i18n.language, 'Content-Type': 'application/json' },
      })
      const json = await response.json().catch(() => undefined) as { doc?: Record<string, unknown>; message?: string; errors?: { message?: string }[] } | undefined
      if (!response.ok || !json?.doc) return fail(json?.errors?.[0]?.message)
      await resetForm(json.doc)
      toast.success(json.message)
      incrementVersionCount()
      setMostRecentVersionIsAutosaved(false)
      setUnpublishedVersionCount(0)
    } catch {
      fail()
    }
  }, [api, collectionSlug, globalSlug, id, i18n.language, incrementVersionCount, locale, resetForm, setMostRecentVersionIsAutosaved, setUnpublishedVersionCount, t])

  const canUpdate = docPermissions?.update
  if (!statusToRender) return null
  const displayStatusKey = isTrashed ? (hasPublishedDoc ? 'previouslyPublished' : 'previouslyDraft') : statusToRender
  return (
    <div className="status" title={`${t('version:status')}: ${t(`version:${displayStatusKey}`)}`}>
      <div className="status__value-wrap">
        <span className="status__label">{t('version:status')}: </span>
        <span className="status__value">{t(`version:${displayStatusKey}`)}</span>
        {!isTrashed && canUpdate && hasPublishedDoc && statusToRender === 'changed' && (
          <Fragment>
            {' — '}
            <Button buttonStyle="none" className="status__action" id="action-revert-to-published" onClick={() => toggleModal(revertModalSlug)}>
              {t('version:revertToPublished')}
            </Button>
            <ConfirmationModal
              body={t('version:aboutToRevertToPublished')} confirmingLabel={t('version:reverting')}
              heading={t('version:confirmRevertToSaved')} modalSlug={revertModalSlug} onConfirm={() => { void performAction() }}
            />
          </Fragment>
        )}
      </div>
    </div>
  )
}

'use client'

import { SelectField, useDocumentInfo, useTranslation } from '@payloadcms/ui'
import type { SelectFieldClientProps } from 'payload'
import { adminMessage } from '../../i18n/admin'
import { fixedGenreText, isFixedGenre } from '../../lib/content/address-text'
import styles from './address.module.css'

// HIY-67: what the form and list of taxonomy terms show about the genres the site names. The
// server refuses the changes in any case (collections/TaxonomyTerms.ts).

function useFixedGenre() {
  const { savedDocumentData } = useDocumentInfo()
  return isFixedGenre(savedDocumentData?.kind, savedDocumentData?.slug)
}

function useSay() {
  const { i18n } = useTranslation()
  return (text: { en: string; zh: string }) => adminMessage(i18n.language, text.en, text.zh)
}

export function FixedGenreNotice() {
  const isFixed = useFixedGenre()
  const say = useSay()
  if (!isFixed) return null
  return (
    <div className={styles.notice}>
      <span className={styles.lockIcon} aria-hidden="true" />
      <span>{say(fixedGenreText.noticeBefore)}<b>{say(fixedGenreText.noticeStrong)}</b>{say(fixedGenreText.noticeAfter)}</span>
    </div>
  )
}

export function TermKindField(props: SelectFieldClientProps) {
  const isFixed = useFixedGenre()
  const say = useSay()
  if (!isFixed) return <SelectField {...props} />
  return (
    <div className={`${styles.locked} ${styles.kind}`}>
      <SelectField {...props} readOnly />
      <div className="field-description"><p>{say(fixedGenreText.kind)}</p></div>
    </div>
  )
}

// Payload's own "Delete" gives way to one that says why it cannot be used. The menu is drawn only
// while open, so the rule that hides it lives no longer than that.
export function FixedGenreMenu() {
  const isFixed = useFixedGenre()
  const { hasDeletePermission } = useDocumentInfo()
  const { t } = useTranslation()
  const say = useSay()
  if (!isFixed || !hasDeletePermission) return null
  return (
    <div className={styles.menu}>
      {/* The menu is capped at a height that hides the reason below the fold on a narrow screen. */}
      <style>{'#action-delete { display: none !important; } .popup__scroll-container:has(#fixed-genre-no-delete) { max-height: none; }'}</style>
      <button type="button" className={`popup-button-list__button ${styles.menuDelete}`} disabled aria-describedby="fixed-genre-no-delete">
        <span className={styles.lockIcon} aria-hidden="true" />{t('general:delete')}
      </button>
      <small id="fixed-genre-no-delete" className={styles.menuReason}>{say(fixedGenreText.noDelete)}</small>
    </div>
  )
}

export function FixedGenreListNote() {
  const say = useSay()
  return <p className={styles.listNote}>{say(fixedGenreText.listNote)}</p>
}

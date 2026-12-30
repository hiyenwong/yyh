'use client'

import { useTranslation } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import { SaveKeepingChanges } from './SaveKeepingChanges'

// These pages have no drafts, so the button says that saving makes the text public.
export function SaveAtOnce() {
  const { i18n } = useTranslation()
  return <SaveKeepingChanges label={adminMessage(i18n.language, 'Save and make public', '保存并公开')} />
}

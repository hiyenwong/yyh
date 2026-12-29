'use client'

import { ConfirmationModal } from '@payloadcms/ui'
import { adminMessage } from '../../i18n/admin'
import styles from './language-status.module.css'
import { changedNotice, type Action, type Progress } from './publish-text'

type Props = { slug: string; ui: string; action: Action; hasUnsaved: boolean; progress?: Progress }

// Stops a publication or take-down when someone else saved after the page was opened. Nothing is saved or published.
export function PublishChangedNotice({ slug, ui, action, hasUnsaved, progress }: Props) {
  return <ConfirmationModal
    modalSlug={slug}
    heading={action === 'publish' ? adminMessage(ui, 'Publish', '发布') : adminMessage(ui, 'Take down', '下线')}
    confirmLabel={adminMessage(ui, 'Reload the page', '刷新页面')} cancelLabel={adminMessage(ui, 'Cancel', '取消')}
    onConfirm={() => window.location.reload()}
    body={<div className={styles.confirm}>{changedNotice(ui, action, hasUnsaved, progress).map((line) => <p key={line}>{line}</p>)}</div>}
  />
}

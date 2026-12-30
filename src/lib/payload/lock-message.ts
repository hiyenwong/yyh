import { Locked, type AfterErrorHook } from 'payload'
import { adminMessage } from '../../i18n/admin'

// Only Payload's explicit other-editor lock failure is mapped. Permissions, stale versions and
// network errors retain their own classification, without exposing the other editor's identity.
export const localizeLockError: AfterErrorHook = ({ error, req }) => {
  if (!(error instanceof Locked)) return
  return { response: { errors: [{ message: adminMessage(req.i18n.language,
    'Document locked. Another user is editing this record. You cannot save changes right now. Try again later.',
    '文档已锁定。其他用户正在编辑此记录，暂时无法保存。请稍后重试。') }] } }
}

'use client'

import { useAuth, useDocumentInfo, useTranslation } from '@payloadcms/ui'
import { canManage, canManageAny } from '../../access/collection-keys'
import { adminMessage } from '../../i18n/admin'
import styles from './permissions.module.css'
import { usePathname } from 'next/navigation'

export function PermissionNotice() {
  const { user } = useAuth()
  const { collectionSlug, globalSlug, id, savedDocumentData } = useDocumentInfo()
  const pathname = usePathname()
  const { i18n: { language } } = useTranslation()
  const key = collectionSlug ?? globalSlug ?? pathname.match(/\/(?:collections|globals)\/([^/]+)/)?.[1] ?? ''
  const allowed = key === 'media' ? canManageAny(user) : canManage(user, key === 'taxonomyTerms' ? 'artworks' : key)
  const editorMedia = key === 'media' && user?.role !== 'admin'
  return <>
    {!allowed && <section className={styles.notice} role="note"><strong>{adminMessage(language, 'Read only', '只读')}</strong><p>{adminMessage(language, 'This is the published content. To change it, ask an admin.', '你看到的是已发布的内容。如需修改，请联系管理员。')}</p>{savedDocumentData && 'title' in savedDocumentData && <>{!savedDocumentData.title && <p>{adminMessage(language, 'Chinese is not published', '中文尚未发布')}</p>}{!savedDocumentData._other_title && <p>{adminMessage(language, 'English is not published', '英文尚未发布')}</p>}</>}</section>}
    {editorMedia && <section className={styles.notice} role="note"><strong>{adminMessage(language, 'Admins manage image files', '图片文件由管理员管理')}</strong><p>{adminMessage(language, id ? 'Only admins can replace, crop, refocus or delete images. To use a different image, upload a new one and select it in the content.' : 'Editors cannot crop during upload or replace the file later. Prepare the image before you upload it.', id ? '替换、裁剪、调整焦点和删除需要管理员操作。要换图，请上传新图，再到内容里改选。' : '编辑上传时不能裁剪，保存后也不能自己替换。请先把图片处理好再上传。')}</p></section>}
    {editorMedia && <style>{id ? '.file-field__edit, .file-details__remove, .file-field__remove { display:none !important; }' : '.file-field__edit { display:none !important; }'}</style>}
    {!allowed && globalSlug && <style>{'.doc-controls__dots { display:none !important; }'}</style>}
  </>
}

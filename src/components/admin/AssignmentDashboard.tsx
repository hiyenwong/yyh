'use client'

import { useAuth, useTranslation } from '@payloadcms/ui'
import { canManageAny } from '../../access/collection-keys'
import { adminMessage } from '../../i18n/admin'
import styles from './permissions.module.css'

export function AssignmentDashboard() {
  const { user } = useAuth()
  const { i18n: { language } } = useTranslation()
  if (user?.role !== 'editor') return null
  return <section className={styles.notice} role="note"><h2>{canManageAny(user) ? adminMessage(language, 'Your content', '你负责的内容') : adminMessage(language, 'Nothing is assigned to you yet', '还没有分配给你的内容')}</h2><p>{adminMessage(language, 'You can view other published content but not edit it. Ask an admin to change your assignments.', '其他内容可以查看已发布的部分，不能修改。请联系管理员调整分配。')}</p></section>
}

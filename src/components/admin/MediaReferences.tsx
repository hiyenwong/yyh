'use client'

import { useAuth, useConfig, useDocumentInfo, useTranslation } from '@payloadcms/ui'
import { useCallback, useEffect, useState } from 'react'
import type { MediaUse } from '../../lib/media/references'
import { adminMessage } from '../../i18n/admin'
import styles from './permissions.module.css'

const resourceNames: Record<string, [string, string]> = {
  artworks: ['Artworks', '作品'], exhibitions: ['Exhibitions', '展览'], articles: ['Articles', '文章'], publications: ['Publications', '出版物'],
  biographyEvents: ['Biography Events', '生平事件'], homePage: ['Home Page', '首页设置'], aboutPage: ['About Page', '简介设置'], siteSettings: ['Site Settings', '站点设置'],
}

export function MediaReferences() {
  const { user } = useAuth()
  const { id } = useDocumentInfo()
  const { config: { routes: { api, admin } } } = useConfig()
  const { i18n: { language } } = useTranslation()
  const [report, setReport] = useState<{ blocking: MediaUse[]; historical: MediaUse[] }>()
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    if (!id || user?.role !== 'admin') return
    const response = await fetch(`${api}/media/${id}/references`, { credentials: 'include' })
    if (!response.ok) throw new Error('Reference check failed')
    return await response.json() as { blocking: MediaUse[]; historical: MediaUse[] }
  }, [api, id, user?.role])
  useEffect(() => {
    let active = true
    load().then((next) => { if (active) { setReport(next); setFailed(false) } }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [load])
  if (!id || user?.role !== 'admin') return null
  const historyCount = new Set(report?.historical.map((use) => `${use.resource}:${use.versionId}`) ?? []).size
  return <section className={styles.notice} aria-live="polite">
    {!report && !failed && <p>{adminMessage(language, 'Loading…', '正在载入…')}</p>}
    {failed && <p role="alert">{adminMessage(language, 'We cannot check where this image is used right now', '暂时无法检查哪些地方在用这张图')}</p>}
    {report && <>
      <strong>{report.blocking.length
        ? adminMessage(language, `Cannot delete: this image is used in ${report.blocking.length} places`, `不能删除：${report.blocking.length} 处内容正在使用这张图`)
        : historyCount ? adminMessage(language, `${historyCount} earlier versions still use this image`, `${historyCount} 个旧版本仍在使用这张图`)
          : adminMessage(language, 'This image is not in use', '这张图暂未被使用')}</strong>
      <ul>{report.blocking.map((use, index) => <li key={index}>
        <a href={use.id ? `${admin}/collections/${use.resource}/${use.id}` : `${admin}/globals/${use.resource}`} target="_blank" rel="noreferrer">
          {adminMessage(language, ...(resourceNames[use.resource] ?? [use.resource, use.resource]))}{use.id ? ` #${use.id}` : ''}
        </a> · {use.field === 'body' ? adminMessage(language, 'Body', '正文') : use.field === 'quoteBody' ? adminMessage(language, 'Quotes body', '语录正文') : adminMessage(language, 'Image', '图片')}
        {' · '}{use.state === 'published' ? adminMessage(language, 'published', '已发布') : adminMessage(language, 'latest draft', '最新草稿')}
      </li>)}</ul>
      {!report.blocking.length && historyCount > 0 && <p>{adminMessage(language, 'You can delete it, but the image will be missing if you restore these versions later.', '可以删除，但以后恢复这些旧版本时，图片会缺失。')}</p>}
    </>}
    <button type="button" onClick={() => { load().then((next) => { setReport(next); setFailed(false) }).catch(() => setFailed(true)) }}>{adminMessage(language, 'Check again', '重新检查')}</button>
  </section>
}

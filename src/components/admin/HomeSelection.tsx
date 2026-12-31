'use client'

import { useAuth, useConfig, useDocumentEvents, useField, useFormFields, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useEffect, useState } from 'react'
import { adminMessage } from '../../i18n/admin'
import { countShown, selectedIds, selectionItem, type SelectionItem } from '../../lib/content/home-selection'
import styles from './home-admin.module.css'

type Props = { path: string; collection: 'artworks' | 'exhibitions' | 'quotes'; limit: number }

function useSelection(collection: Props['collection'], key: string) {
  const { config: { routes, serverURL } } = useConfig()
  const { mostRecentUpdate } = useDocumentEvents()
  const [state, setState] = useState<{ key: string; items: Map<number, SelectionItem>; failed: boolean }>()

  useEffect(() => {
    if (!key) return
    const request = new AbortController()
    const query = new URLSearchParams({ locale: 'all', depth: '1', pagination: 'false', 'where[id][in]': key })
    fetch(formatAdminURL({ apiRoute: routes.api, path: `/${collection}?${query}`, serverURL }), { credentials: 'include', signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`${collection} returned ${response.status}`)
        const { docs }: { docs: Record<string, unknown>[] } = await response.json()
        const items = docs.flatMap((doc) => selectionItem(collection, doc) ?? [])
        setState({ key, failed: false, items: new Map(items.map((item) => [item.id, item])) })
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return
        console.error(error)
        setState({ key, failed: true, items: new Map() })
      })
    return () => request.abort()
  }, [collection, key, mostRecentUpdate, routes.api, serverURL])

  return state
}

// Why a selected item is missing from one or both pages.
function notes({ name, published }: SelectionItem): { en: string; zh: string }[] {
  if (!published.length) return [{ en: 'Not published', zh: '未发布' }]
  return [
    ...(!published.includes('zh') ? [{ en: 'Chinese not published', zh: '中文未发布' }] : !name.zh ? [{ en: 'No Chinese', zh: '缺中文' }] : []),
    ...(!published.includes('en') ? [{ en: 'English not published', zh: '英文未发布' }] : !name.en ? [{ en: 'No English', zh: '缺英文' }] : []),
  ]
}

export function HomeSelection({ path, collection, limit }: Props) {
  const { user } = useAuth()
  const { initialValue, setValue } = useField({ path })
  const { i18n } = useTranslation()
  const language = i18n.language === 'zh' ? 'zh' : 'en'
  const ids = selectedIds(useFormFields(([fields]) => fields[path]?.value))
  const error = useFormFields(([fields]) => fields[path]?.valid === false ? fields[path].errorMessage : undefined)
  const key = ids.join(',')
  const selection = useSelection(collection, key)
  const originalIds = selectedIds(initialValue)
  const originalKey = originalIds.join(',')
  const originalSelection = useSelection(collection, originalKey)
  const items = selection?.items ?? new Map<number, SelectionItem>()
  const isLoaded = !key || (selection?.key === key && !selection.failed)
  const locked = user?.role !== 'admin' && originalSelection?.key === originalKey && !originalSelection.failed
    ? originalIds.map((id, index) => ({ id, index })).filter(({ id }) => !originalSelection.items.has(id)) : []
  const shown = (locale: 'en' | 'zh') => isLoaded ? countShown(ids, items, locale, limit) : '…'

  return <div className={styles.selection} data-over={ids.length > limit || undefined}>
    {user?.role !== 'admin' && <p>{adminMessage(language, 'You can move locked items, but removing one prevents saving. Ask an admin for changes.', '带锁的条目可以调整位置，但移除后无法保存。如需处理，请联系管理员。')}</p>}
    {locked.filter(({ id }) => !ids.includes(id)).map(({ id, index }) => <p key={id} role="alert">#{id} · {adminMessage(language, 'No access (not published)', '无权查看（未发布）')} <button type="button" onClick={() => {
      const restored = [...ids]; restored.splice(Math.min(index, restored.length), 0, id); setValue(path === 'featuredArtwork' ? id : restored)
    }}>{adminMessage(language, `Put #${id} back`, `放回 #${id}`)}</button></p>)}
    <p className={styles.count} role="status">
      <strong>{adminMessage(language, `${ids.length} of ${limit} selected`, `已选 ${ids.length} / ${limit}`)}</strong>
      {ids.length > limit && <em>{adminMessage(language, `Remove ${ids.length - limit}`, `请移除 ${ids.length - limit} 项`)}</em>}
      {ids.length > 0 && <span>{adminMessage(language,
        `Shown on the Chinese page: ${shown('zh')} · English page: ${shown('en')}`,
        `中文首页显示 ${shown('zh')} 项 · 英文首页显示 ${shown('en')} 项`)}</span>}
    </p>
    {/* Payload cuts long messages short in the bubble above the field. */}
    {error && ids.length <= limit && <p className={styles.warning}>{error}</p>}
    {selection?.failed && selection.key === key && <p className={styles.warning}>
      {adminMessage(language, 'The selected items could not be loaded. Reload the page.', '无法读取所选内容，请刷新页面。')}
    </p>}
    {ids.length > 0 && <ol className={styles.items}>
      {ids.map((id, index) => {
        const item = items.get(id)
        return <li key={`${id}-${index}`} data-over={index >= limit || undefined}>
          <span className={styles.position}>{index + 1}</span>
          {collection !== 'quotes' && (item?.thumbnail
            // eslint-disable-next-line @next/next/no-img-element -- already a small derivative
            ? <img src={item.thumbnail} alt="" width={48} height={48} loading="lazy" />
            : <span className={styles.blank} aria-hidden="true" />)}
          <span className={styles.title}>{item ? item.name[language] ?? item.name[language === 'zh' ? 'en' : 'zh'] ?? `#${id}` : `🔒 #${id} · ${adminMessage(language, 'No access (not published)', '无权查看（未发布）')}`}</span>
          <span className={styles.meta}>{item?.meta.join(' · ')}</span>
          {item && notes(item).map((note) => <span key={note.en} className={styles.warning}>{adminMessage(language, note.en, note.zh)}</span>)}
        </li>
      })}
    </ol>}
  </div>
}

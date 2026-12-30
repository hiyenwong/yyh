'use client'

import { useConfig, useDocumentInfo } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useCallback, useEffect, useState } from 'react'
import type { LanguageStatus } from '../../lib/content/languages'

export const statusChanged = 'yyh:language-status-changed'

// What visitors see in each language, read again after every save.
export function useLanguageStatus() {
  const { config: { routes, serverURL } } = useConfig()
  const { collectionSlug, id, lastUpdateTime, versionCount, hasPublishedDoc } = useDocumentInfo()
  const [state, setState] = useState<{ status?: LanguageStatus; hasFailed: boolean }>({ hasFailed: false })
  const base = id ? formatAdminURL({ apiRoute: routes.api, path: `/${collectionSlug}/${id}`, serverURL }) : undefined

  const read = useCallback(async (signal?: AbortSignal): Promise<LanguageStatus | undefined> => {
    if (!base) return undefined
    const response = await fetch(`${base}/languages`, { credentials: 'include', signal })
    if (!response.ok) throw new Error(`Language status returned ${response.status}`)
    return response.json()
  }, [base])

  useEffect(() => {
    const request = new AbortController()
    read(request.signal).then((status) => setState({ status, hasFailed: false })).catch((error: unknown) => {
      if (request.signal.aborted) return
      console.error(error)
      setState({ hasFailed: true })
    })
    return () => request.abort()
  }, [read, lastUpdateTime, versionCount, hasPublishedDoc])

  const load = async () => {
    const status = await read()
    setState({ status, hasFailed: false })
    return status
  }

  // Another part of the page changed what is public, for example by publishing a language.
  useEffect(() => {
    const reload = () => { read().then((status) => setState({ status, hasFailed: false })).catch(console.error) }
    window.addEventListener(statusChanged, reload)
    return () => window.removeEventListener(statusChanged, reload)
  }, [read])

  return { ...state, base, load }
}

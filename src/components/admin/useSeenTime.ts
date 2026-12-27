'use client'

import { useDocumentInfo } from '@payloadcms/ui'
import { useEffect, useRef } from 'react'
import type { LanguageStatus } from '../../lib/content/languages'

// The time of the newest draft this page has seen: the one it opened with or saved itself, and the
// one its own publishing and take-downs left. A draft newer than that was saved by someone else.
export function useSeenTime() {
  const { savedDocumentData } = useDocumentInfo()
  const saved = typeof savedDocumentData?.updatedAt === 'string' ? savedDocumentData.updatedAt : undefined
  const seen = useRef(saved)
  useEffect(() => { seen.current = saved }, [saved])
  return {
    hasChanged: (status?: Pick<LanguageStatus, 'updatedAt'>): boolean => Boolean(status?.updatedAt && seen.current && status.updatedAt !== seen.current),
    remember: (status?: Pick<LanguageStatus, 'updatedAt'>): void => { if (status?.updatedAt) seen.current = status.updatedAt },
  }
}

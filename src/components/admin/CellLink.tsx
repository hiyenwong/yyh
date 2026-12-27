'use client'

import { useListDrawerContext } from '@payloadcms/ui'
import Link from 'next/link'
import type { ReactNode } from 'react'
import styles from './cell-link.module.css'

// Link of a custom first column. In a list drawer (the picker of a relationship) a click selects the row,
// the way Payload's own first column does; elsewhere it opens the record.
export function CellLink({ href, collectionSlug, doc, children }: { href: string; collectionSlug: string; doc: Record<string, unknown>; children: ReactNode }) {
  const { drawerSlug, onSelect } = useListDrawerContext()
  if (!drawerSlug) return <Link href={href} prefetch={false}>{children}</Link>
  return (
    <button type="button" className={styles.select} onClick={() => onSelect?.({ collectionSlug, doc, docID: doc.id } as never)}>
      {children}
    </button>
  )
}

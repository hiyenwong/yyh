'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { rememberWorkReturn } from './WorksScroll'
import styles from './archive.module.css'

export function ViewerNav({ previous, next, close, zh }: { previous?: string; next?: string; close: string; zh: boolean }) {
  const router = useRouter()
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
      const destination = event.key === 'ArrowLeft' ? previous : event.key === 'ArrowRight' ? next : event.key === 'Escape' ? close : undefined
      if (destination) {
        event.preventDefault()
        if (event.key === 'Escape') rememberWorkReturn(destination)
        router.push(destination, { scroll: event.key !== 'Escape' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [router, previous, next, close])

  return <nav className={styles.viewerNav} aria-label={zh ? '作品导航' : 'Artwork navigation'}>
    {previous ? <Link href={previous}>{zh ? '上一件' : 'Previous work'}</Link> : <span aria-disabled="true">{zh ? '上一件' : 'Previous work'}</span>}
    <Link href={close} scroll={false} onNavigate={() => rememberWorkReturn(close)}>{zh ? '关闭' : 'Close'}</Link>
    {next ? <Link href={next}>{zh ? '下一件' : 'Next work'}</Link> : <span aria-disabled="true">{zh ? '下一件' : 'Next work'}</span>}
  </nav>
}

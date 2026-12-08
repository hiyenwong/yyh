'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { rememberWorkReturn } from './WorksScroll'
import styles from './archive.module.css'

export function ViewerNav({ previous, next, close, zh }: { previous?: string; next?: string; close: string; zh: boolean }) {
  const router = useRouter()
  const nav = useRef<HTMLElement>(null)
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
    const element = nav.current
    window.addEventListener('keydown', onKey)
    element?.setAttribute('data-keyboard-ready', 'true')
    return () => {
      window.removeEventListener('keydown', onKey)
      element?.removeAttribute('data-keyboard-ready')
    }
  }, [router, previous, next, close])

  return <nav ref={nav} className={styles.viewerNav} aria-label={zh ? '作品导航' : 'Artwork navigation'}>
    {previous ? <Link href={previous} aria-label={zh ? '上一件' : 'Previous work'}>‹</Link> : <span />}
    <Link href={close} scroll={false} aria-label={zh ? '关闭' : 'Close'} onNavigate={() => rememberWorkReturn(close)}>×</Link>
    {next ? <Link href={next} aria-label={zh ? '下一件' : 'Next work'}>›</Link> : <span />}
  </nav>
}

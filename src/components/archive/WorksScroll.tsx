'use client'

import { useLayoutEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { canonicalWorksRoute } from '../../lib/content/queries'

const originKey = 'yyh:works-origin'
const scrollKey = 'yyh:works-scroll'
const returnKey = 'yyh:works-return'

function activeWorksRoute(): string {
  const section = document.querySelector<HTMLElement>('[data-archive-page="works"]')
  const effective = section?.dataset.worksRoute
  return canonicalWorksRoute(effective || (window.location.pathname + window.location.search))
}

function syncHeaderHeightNow(): void {
  const header = document.querySelector<HTMLElement>('header')
  const height = header?.getBoundingClientRect().height ?? 0
  if (height > 0) {
    document.documentElement.style.setProperty('--site-header-height', `${height}px`)
  }
}

export function rememberWorkReturn(destination: string): void {
  try {
    const key = canonicalWorksRoute(destination)
    if (sessionStorage.getItem(originKey) === key) sessionStorage.setItem(returnKey, key)
  } catch {
    // Browsers can disable session storage.
  }
}

export function WorkListLink({ href, className, children, prefetch }: {
  href: string
  className: string
  children: ReactNode
  prefetch?: false
}) {
  const remember = () => {
    try {
      sessionStorage.setItem(originKey, activeWorksRoute())
      sessionStorage.setItem(scrollKey, String(window.scrollY))
    } catch {
      // The viewer link works when session storage is disabled.
    }
  }
  return <Link href={href} className={className} prefetch={prefetch} onNavigate={remember}>{children}</Link>
}

export function RestoreWorksScroll({ effectiveRoute }: { effectiveRoute?: string }) {
  useLayoutEffect(() => {
    let targetY: number | null = null
    try {
      const current = canonicalWorksRoute(effectiveRoute || (window.location.pathname + window.location.search))
      if (sessionStorage.getItem(returnKey) !== current) return
      const y = Number(sessionStorage.getItem(scrollKey))
      sessionStorage.removeItem(returnKey)
      sessionStorage.removeItem(originKey)
      sessionStorage.removeItem(scrollKey)
      if (!Number.isFinite(y)) return
      targetY = y
    } catch {
      return
    }

    if (targetY === null) return
    const restore = () => {
      syncHeaderHeightNow()
      window.scrollTo(0, targetY!)
    }

    restore()

    let cancelled = false
    const cancel = () => { cancelled = true }
    const cancelEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    for (const type of cancelEvents) window.addEventListener(type, cancel, { passive: true, once: true })

    // Guard one animation frame in case post-commit layout or sticky header ResizeObserver settles asynchronously.
    const frame1 = window.requestAnimationFrame(() => {
      if (cancelled) return
      if (Math.abs(window.scrollY - targetY!) > 1) restore()
      frame2 = window.requestAnimationFrame(() => {
        if (!cancelled && Math.abs(window.scrollY - targetY!) > 1) restore()
      })
    })
    let frame2 = 0

    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame1)
      window.cancelAnimationFrame(frame2)
      for (const type of cancelEvents) window.removeEventListener(type, cancel)
    }
  }, [effectiveRoute])
  return null
}

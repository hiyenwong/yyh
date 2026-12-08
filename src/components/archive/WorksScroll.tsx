'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'

const originKey = 'yyh:works-origin'
const scrollKey = 'yyh:works-scroll'
const returnKey = 'yyh:works-return'

function currentRoute(): string {
  return window.location.pathname + window.location.search
}

export function rememberWorkReturn(destination: string): void {
  try {
    if (sessionStorage.getItem(originKey) === destination) sessionStorage.setItem(returnKey, destination)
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
      sessionStorage.setItem(originKey, currentRoute())
      sessionStorage.setItem(scrollKey, String(window.scrollY))
    } catch {
      // The viewer link works when session storage is disabled.
    }
  }
  return <Link href={href} className={className} prefetch={prefetch} onNavigate={remember}>{children}</Link>
}

export function RestoreWorksScroll() {
  useEffect(() => {
    try {
      if (sessionStorage.getItem(returnKey) !== currentRoute()) return
      const y = Number(sessionStorage.getItem(scrollKey))
      sessionStorage.removeItem(returnKey)
      sessionStorage.removeItem(originKey)
      sessionStorage.removeItem(scrollKey)
      if (Number.isFinite(y)) window.scrollTo(0, y)
    } catch {
      // Browsers can disable session storage.
    }
  }, [])
  return null
}

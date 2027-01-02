'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef } from 'react'
import type { Locale } from '../../i18n/locale'
import styles from './shell.module.css'

export function SiteHeader({ locale, languageSwitch, fallbackPathname = '', fallbackQuery = '' }: {
  locale: Locale
  languageSwitch: boolean
  fallbackPathname?: string
  fallbackQuery?: string
}) {
  const header = useRef<HTMLElement>(null)
  // Pages that sit beside the header (the timeline filters) size themselves to it.
  useEffect(() => {
    const element = header.current
    if (!element) return
    const publish = () => {
      const height = element.getBoundingClientRect().height
      // Keep the last measured height while the header is hidden on viewer/detail pages so returning to /works does not jump by one header height.
      if (height > 0) {
        document.documentElement.style.setProperty('--site-header-height', `${height}px`)
      }
    }
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return <header ref={header} className={styles.header}>
    <Suspense fallback={<HeaderContent locale={locale} languageSwitch={languageSwitch} pathname={fallbackPathname} query={fallbackQuery} />}>
      <CurrentHeader locale={locale} languageSwitch={languageSwitch} />
    </Suspense>
  </header>
}

function CurrentHeader({ locale, languageSwitch }: { locale: Locale; languageSwitch: boolean }) {
  const pathname = usePathname()
  const query = useSearchParams().toString()
  return <HeaderContent locale={locale} languageSwitch={languageSwitch} pathname={pathname} query={query} />
}

function HeaderContent({ locale, languageSwitch, pathname, query }: { locale: Locale; languageSwitch: boolean; pathname: string; query: string }) {
  const params = new URLSearchParams(query)
  const chinese = locale === 'zh'
  const root = `/${locale}`
  const translated = `/${chinese ? 'en' : 'zh'}${pathname.slice(root.length)}${query ? `?${query}` : ''}`
  // A language switch on a search page with a term would prefetch the other language's search, which counts against the search quota.
  const searchingTerm = /^\/(en|zh)\/search\/?$/.test(pathname) && params.getAll('q').some((term) => term !== '')
  const currentLocation = pathname && pathname !== root && !/^\/(en|zh)\/search\/?$/.test(pathname)
    ? `${pathname}${query ? `?${query}` : ''}`
    : ''
  const searchHref = currentLocation && currentLocation.length <= 240
    ? `${root}/search?back=${encodeURIComponent(currentLocation)}`
    : `${root}/search`
  const links = [
    [`${root}/works`, chinese ? '作品' : 'Works'],
    [`${root}/timeline?types=exhibition`, chinese ? '展览' : 'Exhibition'],
    [`${root}/timeline`, chinese ? '年表' : 'Biography'],
    [`${root}/about`, chinese ? '简介' : 'About'],
  ]

  return <>
    <Link href={root} className={styles.wordmark} aria-current={pathname === root ? 'page' : undefined}>
      {chinese ? '余友涵档案' : 'YU YOUHAN ARCHIVE'}
    </Link>
    <div className={styles.navigation}>
        <nav aria-label={chinese ? '主导航' : 'Main navigation'}>
          {links.map(([href, label]) => {
            const [path, filter] = href.split('?')
            const currentPath = pathname === path || pathname.startsWith(path + '/')
            const current = currentPath && (path.endsWith('/timeline')
              ? (params.get('types') === 'exhibition') === Boolean(filter)
              : true)
            return <Link key={href} href={href} aria-current={current ? 'page' : undefined}>{label}</Link>
          })}
        </nav>
        <div className={styles.tools}>
          <Link className={styles.searchIcon} href={searchHref} aria-label={chinese ? '搜索' : 'Search'} />
          {languageSwitch && <Link className={styles.langSwitch} href={translated} prefetch={searchingTerm ? false : undefined} lang={chinese ? 'en' : 'zh-Hans'}>{chinese ? 'EN' : '中'}</Link>}
        </div>
    </div>
  </>
}

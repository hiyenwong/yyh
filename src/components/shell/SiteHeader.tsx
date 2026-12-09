'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import type { Locale } from '../../i18n/locale'
import styles from './shell.module.css'

export function SiteHeader({ locale }: { locale: Locale }) {
  const chinese = locale === 'zh'
  return <header className={styles.header}>
    <Link href={`/${locale}`} className={styles.wordmark}>{chinese ? '余友涵档案' : 'YU YOUHAN ARCHIVE'}</Link>
    <Suspense fallback={<Navigation locale={locale} pathname={`/${locale}`} query="" />}>
      <CurrentNavigation locale={locale} />
    </Suspense>
  </header>
}

function CurrentNavigation({ locale }: { locale: Locale }) {
  const pathname = usePathname()
  const query = useSearchParams().toString()
  return <Navigation locale={locale} pathname={pathname} query={query} />
}

function Navigation({ locale, pathname, query }: { locale: Locale; pathname: string; query: string }) {
  const params = new URLSearchParams(query)
  const chinese = locale === 'zh'
  const root = `/${locale}`
  const translated = `/${chinese ? 'en' : 'zh'}${pathname.slice(root.length)}${query ? `?${query}` : ''}`
  const links = [
    [root, chinese ? '首页' : 'Home'],
    [`${root}/works`, chinese ? '作品' : 'Works'],
    [`${root}/timeline?types=exhibition`, chinese ? '展览' : 'Exhibition'],
    [`${root}/timeline`, chinese ? '年表' : 'Biography'],
    [`${root}/about`, chinese ? '简介' : 'About'],
  ]

  return (
    <div className={styles.navigation}>
        <nav aria-label={chinese ? '主导航' : 'Main navigation'}>
          {links.map(([href, label]) => {
            const [path, filter] = href.split('?')
            const currentPath = pathname === path || (path !== root && pathname.startsWith(path + '/'))
            const current = currentPath && (path.endsWith('/timeline')
              ? (params.get('types') === 'exhibition') === Boolean(filter)
              : true)
            return <Link className={href === root ? styles.homeLink : undefined} key={href} href={href} aria-current={current ? 'page' : undefined}>{label}</Link>
          })}
        </nav>
        <div className={styles.tools}>
          <Link className={styles.searchIcon} href={`${root}/search`} aria-label={chinese ? '搜索' : 'Search'} />
          <Link href={translated} lang={chinese ? 'en' : 'zh-Hans'}>{chinese ? 'EN' : '中文'}</Link>
        </div>
    </div>
  )
}

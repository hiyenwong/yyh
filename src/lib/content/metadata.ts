import type { Metadata } from 'next'
import type { Locale } from '../../i18n/locale'
import { publicLocales } from '../../i18n/public-locales'
import type { ArchiveEntry } from './types'

export function siteOrigin(): string {
  return new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin
}

export function siteBasePath(): string {
  const { pathname } = new URL(process.env.SITE_URL ?? 'http://localhost:3000')
  return pathname === '/' ? '' : pathname.replace(/\/+$/, '')
}

/** Title for pages that do not exist; every document needs a non-empty title. */
export function notFoundMetadata(locale: Locale): Metadata {
  locale = publicLocales.includes(locale) ? locale : 'en'
  return {
    title: `${locale === 'zh' ? '页面未找到' : 'Page not found'} | ${locale === 'zh' ? '余友涵档案' : 'Yu Youhan Archive'}`,
    robots: { index: false },
  }
}

export function pageMetadata(locale: Locale, path: string, title: string, description?: string, entry?: ArchiveEntry, published: readonly Locale[] = ['en', 'zh']): Metadata {
  const origin = siteOrigin()
  const basePath = siteBasePath()
  const url = (language: Locale) => `${origin}${basePath}/${language}${path}`
  const image = entry?.images[0]
  const alternates = (['en', 'zh'] as const).filter((language) => published.includes(language) && publicLocales.includes(language))
  return {
    title: `${title} | ${locale === 'zh' ? '余友涵档案' : 'Yu Youhan Archive'}`,
    description,
    alternates: {
      canonical: url(locale),
      ...(publicLocales.length > 1 && { languages: Object.fromEntries(alternates.map((language) => [language === 'zh' ? 'zh-Hans' : 'en', url(language)])) }),
    },
    openGraph: {
      title, description, url: url(locale),
      images: image ? [{ url: new URL(image.url, origin), width: image.width, height: image.height, alt: image.alt }] : undefined,
    },
    robots: process.env.APP_ENV === 'test' ? { index: false, follow: false } : undefined,
  }
}

export function typeLabel(locale: Locale, en: string, zh: string): string {
  return locale === 'zh' ? zh : en
}

import { notFound } from 'next/navigation'

// Every language the data and the admin know. The public site shows `publicLocales` only.
export const locales = ['en', 'zh'] as const
export type Locale = (typeof locales)[number]
export { publicLocales, isPublicLocale, resolvePublicLocales } from './public-locales'

export function assertLocale(value: string): Locale {
  if (value === 'en' || value === 'zh') return value
  notFound()
}

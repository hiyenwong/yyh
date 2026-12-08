import { notFound } from 'next/navigation'

export const locales = ['en', 'zh'] as const
export type Locale = (typeof locales)[number]

export function assertLocale(value: string): Locale {
  if (value === 'en' || value === 'zh') return value
  notFound()
}

import type { ClientField, Field, Where } from 'payload'

export const languages = ['en', 'zh'] as const
export type Language = (typeof languages)[number]
export type LanguageStatus = {
  baseLocale: Language
  needsReview: boolean
  // The shared values visitors see now. Empty while nothing is published.
  shared: Record<string, unknown>
  languages: Record<Language, { isPublished: boolean; hasChanges: boolean; missing: { path: string; label: { en: string; zh: string } }[] }>
}

type AnyField = Field | ClientField
export type SharedField = { path: string; label: unknown; isReadOnly: boolean }

export function asLanguage(value: unknown): Language {
  return value === 'zh' ? 'zh' : 'en'
}

export function otherLanguage(language: Language): Language {
  return language === 'zh' ? 'en' : 'zh'
}

function read(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

export function readPath(value: unknown, path: string): unknown {
  return path.split('.').reduce(read, value)
}

export function writePath(value: Record<string, unknown>, path: string, next: unknown): Record<string, unknown> {
  const [key, ...rest] = path.split('.')
  if (!rest.length) return { ...value, [key]: next }
  return { ...value, [key]: writePath({ ...(value[key] as Record<string, unknown> | undefined) }, rest.join('.'), next) }
}

// Status is one value for most content and one value per language for artworks. When a record
// has a single status, it counts for both languages.
export function publishedLanguages(status: unknown): Language[] {
  if (typeof status === 'string') return status === 'published' ? [...languages] : []
  return languages.filter((language) => read(status, language) === 'published')
}

export function publishedInAny(): Where {
  return { or: languages.map((language) => ({ [`_status.${language}`]: { equals: 'published' } })) }
}

function collect(fields: AnyField[], prefix: string, localized: boolean): SharedField[] {
  return fields.flatMap((field): SharedField[] => {
    const isReadOnly = Boolean(read(field.admin, 'readOnly'))
    const name = 'name' in field ? field.name : undefined
    if ('fields' in field && (field.type === 'group' || !name)) {
      return collect(field.fields as AnyField[], name ? `${prefix}${name}.` : prefix, localized)
    }
    if (!name || field.type === 'ui' || read(field.admin, 'hidden') || name.startsWith('_') || ['id', 'createdAt', 'updatedAt'].includes(name)) return []
    const isLocalized = Boolean('localized' in field && field.localized)
    return isLocalized === localized ? [{ path: prefix + name, label: 'label' in field ? field.label : name, isReadOnly }] : []
  })
}

export function sharedFields(fields: AnyField[]): SharedField[] {
  return collect(fields, '', false)
}

export function textPaths(fields: AnyField[]): string[] {
  return collect(fields, '', true).map(({ path }) => path)
}

function plain(value: unknown): unknown {
  if (value == null || value === '') return null
  if (Array.isArray(value)) return value.length ? value.map(plain) : null
  const id = read(value, 'id')
  return typeof id === 'number' ? id : value
}

export function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(plain(left)) === JSON.stringify(plain(right))
}

import type { ClientField, Field, Where } from 'payload'

export const languages = ['en', 'zh'] as const
export type Language = (typeof languages)[number]
export type LanguageStatus = {
  baseLocale: Language
  needsReview: boolean
  // Whether any language has ever been public, which fixes the web address.
  publishedOnce: boolean
  // The shared values visitors see now. Empty while nothing is published.
  shared: Record<string, unknown>
  // When the newest draft was saved. A page that opened earlier has not seen what was saved since.
  updatedAt: string
  // The shared values whose draft differs from what visitors see, which publishing either language would change.
  sharedChanges: { path: string; label: { en: string; zh: string }; kind: SharedKind; options?: SharedOption[] }[]
  // The shared values of the latest saved draft, whether or not anything is published.
  draft: Record<string, unknown>
  languages: Record<Language, { isPublished: boolean; hasChanges: boolean; missing: { path: string; label: { en: string; zh: string } }[] }>
}

type AnyField = Field | ClientField
// The group is the label of the group that holds the field, so two fields called "Image" can be told apart.
// How a shared value reads in the list of shared changes: its own text, a date, the name of an option, or only the field name.
export type SharedKind = 'value' | 'date' | 'select' | 'name'
export type SharedOption = { value: string; label: { en: string; zh: string } }
export type SharedField = { path: string; label: unknown; group?: unknown; isReadOnly: boolean; kind: SharedKind; options?: SharedOption[] }

const VALUE_TYPES = ['text', 'textarea', 'number', 'checkbox', 'email', 'code']

function kindOf(type: string): SharedKind {
  if (type === 'date') return 'date'
  if (type === 'select' || type === 'radio') return 'select'
  return VALUE_TYPES.includes(type) ? 'value' : 'name'
}

function optionsOf(field: AnyField): SharedOption[] | undefined {
  const options = read(field, 'options')
  if (!Array.isArray(options)) return undefined
  return options.map((option) => {
    const value = typeof option === 'string' ? option : String(read(option, 'value'))
    return { value, label: labelOf(typeof option === 'string' ? option : read(option, 'label'), value) }
  })
}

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

// Quotes have one status for both languages. Other content has one per language, which Payload
// returns as a single value when only one language is requested.
export function publishedLanguages(status: unknown): Language[] {
  if (typeof status === 'string') return status === 'published' ? [...languages] : []
  return languages.filter((language) => read(status, language) === 'published')
}

export function publishedInAny(): Where {
  return { or: languages.map((language) => ({ [`_status.${language}`]: { equals: 'published' } })) }
}

function collect(fields: AnyField[], prefix: string, localized: boolean, group?: unknown): SharedField[] {
  return fields.flatMap((field): SharedField[] => {
    const isReadOnly = Boolean(read(field.admin, 'readOnly'))
    const name = 'name' in field ? field.name : undefined
    if (field.type === 'tabs' && 'tabs' in field && Array.isArray(field.tabs)) {
      return field.tabs.flatMap((tab) => {
        const tabName = 'name' in tab && typeof tab.name === 'string' && tab.name ? tab.name : undefined
        return collect(tab.fields as AnyField[], tabName ? `${prefix}${tabName}.` : prefix, localized, tabName && 'label' in tab ? tab.label : group)
      })
    }
    if ('fields' in field && (field.type === 'group' || !name)) {
      return collect(field.fields as AnyField[], name ? `${prefix}${name}.` : prefix, localized, name && 'label' in field ? field.label : group)
    }
    if (!name || field.type === 'ui' || read(field, 'virtual') || read(field.admin, 'hidden') || read(read(field.admin, 'custom'), 'system') || name.startsWith('_') || ['id', 'createdAt', 'updatedAt'].includes(name)) return []
    const isLocalized = Boolean('localized' in field && field.localized)
    const kind = kindOf(field.type)
    return isLocalized === localized ? [{ path: prefix + name, label: 'label' in field ? field.label : name, group, isReadOnly, kind, ...(kind === 'select' && { options: optionsOf(field) }) }] : []
  })
}

// A field label in both admin languages, whatever form the field gave it.
export function labelOf(label: unknown, fallback: string): { en: string; zh: string } {
  if (typeof label === 'string') return { en: label, zh: label }
  const en = read(label, 'en')
  const zh = read(label, 'zh')
  return { en: typeof en === 'string' ? en : fallback, zh: typeof zh === 'string' ? zh : typeof en === 'string' ? en : fallback }
}

// "Group: Field" in both admin languages, or the field alone when it has no group.
export function labelWithGroup({ label, group, path }: SharedField): { en: string; zh: string } {
  const own = labelOf(label, path)
  if (group === undefined) return own
  const outer = labelOf(group, '')
  return { en: `${outer.en}: ${own.en}`, zh: `${outer.zh}：${own.zh}` }
}

export function sharedFields(fields: AnyField[]): SharedField[] {
  return collect(fields, '', false)
}

export function textPaths(fields: AnyField[]): string[] {
  return collect(fields, '', true).map(({ path }) => path)
}

export function plainValue(value: unknown): unknown {
  if (value == null || value === '') return null
  if (Array.isArray(value)) return value.length ? value.map(plainValue) : null
  const id = read(value, 'id')
  return typeof id === 'number' ? id : value
}

// Rich text counts as empty when it holds neither words nor anything else, such as an image.
export function isBlank(value: unknown): boolean {
  if (typeof value === 'string') return !value.trim()
  const root = read(value, 'root')
  return root ? isEmptyNode(root) : plainValue(value) === null
}

// The social-link reminder: the Chinese name is filled and the English one is not. A row with
// nothing in it yet raises no reminder.
export function needsEnglishLabel(main: unknown, other: unknown): boolean {
  return !isBlank(main) && isBlank(other)
}

function isEmptyNode(node: unknown): boolean {
  const children = read(node, 'children')
  if (Array.isArray(children)) return children.every(isEmptyNode)
  return ['text', 'linebreak', 'tab'].includes(String(read(node, 'type'))) && isBlank(read(node, 'text') ?? '')
}

export function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(plainValue(left)) === JSON.stringify(plainValue(right))
}

// The languages in which visitors have ever seen a record, from what is public now (or about to
// be) and what "publishedOnce" recorded.
export function publishedOnce(live: Record<string, unknown>, publishing: Language[] = []): Language[] {
  const recorded = String(live.publishedOnce ?? '').split(',')
  const published = [...publishedLanguages(live._status), ...publishing]
  return languages.filter((language) => recorded.includes(language) || published.includes(language))
}

import {
  isolateObjectProperty,
  type CollectionSlug,
  type Field,
  type FieldHook,
  type GlobalSlug,
  type PayloadRequest,
} from 'payload'
import { canManage } from '../../access/collections'
import { nestedRequest } from '../../fields/publishing'
import { publishedLanguages, type Language } from '../content/languages'

export const mediaSectionOrder = [
  'artworks',
  'exhibitions',
  'articles',
  'publications',
  'biographyEvents',
  'homePage',
  'aboutPage',
  'siteSettings',
] as const

export type MediaSection = (typeof mediaSectionOrder)[number]

const mediaCollections: readonly MediaSection[] = [
  'artworks',
  'exhibitions',
  'articles',
  'publications',
  'biographyEvents',
]

const mediaGlobals: readonly MediaSection[] = [
  'homePage',
  'aboutPage',
  'siteSettings',
]

export const mediaSectionLabels: Record<MediaSection, { en: string; zh: string }> = {
  artworks: { en: 'Artworks', zh: '作品' },
  exhibitions: { en: 'Exhibitions', zh: '展览' },
  articles: { en: 'Articles', zh: '文章' },
  publications: { en: 'Publications', zh: '出版物' },
  biographyEvents: { en: 'Biography Events', zh: '生平事件' },
  homePage: { en: 'Home Page', zh: '首页设置' },
  aboutPage: { en: 'About Page', zh: '简介设置' },
  siteSettings: { en: 'Site Settings', zh: '站点设置' },
}

export function isMediaSection(value: unknown): value is MediaSection {
  return typeof value === 'string' && (mediaSectionOrder as readonly string[]).includes(value)
}

export type MediaFieldPath = { path: string; rich: boolean; localized: boolean }

export function mediaFieldPaths(fields: Field[], parent = '', parentLocalized = false): MediaFieldPath[] {
  return fields.flatMap((field): MediaFieldPath[] => {
    if ('virtual' in field && field.virtual) return []
    const path = 'name' in field ? `${parent}${field.name}` : parent.replace(/\.$/, '')
    const localized = parentLocalized || Boolean('localized' in field && field.localized)
    if (field.type === 'richText') return [{ path, rich: true, localized }]
    if ((field.type === 'upload' || field.type === 'relationship') && field.relationTo === 'media') {
      return [{ path, rich: false, localized }]
    }
    if (field.type === 'tabs') {
      return field.tabs.flatMap((tab) => {
        const tabLocalized = localized || Boolean('localized' in tab && tab.localized)
        const tabPrefix = 'name' in tab && tab.name ? `${parent}${tab.name}.` : parent
        return mediaFieldPaths(tab.fields, tabPrefix, tabLocalized)
      })
    }
    if ('fields' in field) {
      return mediaFieldPaths(field.fields, 'name' in field ? `${path}.` : parent, localized)
    }
    if (field.type === 'blocks') {
      return field.blocks.flatMap((block) => mediaFieldPaths(block.fields, `${path}.`, localized))
    }
    return []
  })
}

function parseMediaId(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

export function collectMediaIds(value: unknown, rich = true, out = new Set<number>()): Set<number> {
  if (Array.isArray(value)) {
    for (const item of value) collectMediaIds(item, rich, out)
    return out
  }
  if (!value || typeof value !== 'object') {
    if (!rich) {
      const id = parseMediaId(value)
      if (id !== null) out.add(id)
    }
    return out
  }
  const record = value as Record<string, unknown>
  if (rich && (record.type === 'upload' || record.type === 'relationship') && record.relationTo === 'media') {
    return collectMediaIds(record.value, false, out)
  }
  if (rich && (record.type === 'link' || record.type === 'autolink')) {
    // Keep scanning the children; only the embedded media doc is collected here (same rule as references.ts containsMedia).
    const fields = record.fields
    const doc = fields && typeof fields === 'object' ? (fields as Record<string, unknown>).doc : undefined
    if (doc && typeof doc === 'object' && (doc as Record<string, unknown>).relationTo === 'media') {
      collectMediaIds((doc as Record<string, unknown>).value, false, out)
    }
  }
  if (!rich && 'id' in record) {
    const id = parseMediaId(record.id)
    if (id !== null) out.add(id)
    return out
  }
  for (const item of Object.values(record)) {
    collectMediaIds(item, rich, out)
  }
  return out
}

export function readNested(value: unknown, parts: string[]): unknown {
  if (!parts.length) return value
  if (Array.isArray(value)) return value.map((item) => readNested(item, parts))
  return value && typeof value === 'object' ? readNested(Reflect.get(value, parts[0]), parts.slice(1)) : undefined
}

function collectLocalizedMediaIds(
  value: unknown,
  visibleLocales: readonly Language[],
  rich: boolean,
  out: Set<number>,
): void {
  if (Array.isArray(value)) {
    for (const item of value) collectLocalizedMediaIds(item, visibleLocales, rich, out)
    return
  }
  if (!value || typeof value !== 'object') return
  for (const lang of visibleLocales) {
    collectMediaIds(Reflect.get(value, lang), rich, out)
  }
}

export async function mediaUsageById(req: PayloadRequest): Promise<Map<number, MediaSection[]>> {
  if (!req.user) return new Map()
  const scanReq = isolateObjectProperty(nestedRequest(req), ['context'])
  scanReq.context = { ...req.context, isMediaUsageScan: true, isPairRead: true }

  const sectionsByMedia = new Map<number, Set<MediaSection>>()
  const addSection = (mediaId: number, section: MediaSection) => {
    let set = sectionsByMedia.get(mediaId)
    if (!set) {
      set = new Set<MediaSection>()
      sectionsByMedia.set(mediaId, set)
    }
    set.add(section)
  }

  const recordDoc = (
    doc: Record<string, unknown>,
    paths: MediaFieldPath[],
    section: MediaSection,
    visibleLocales: readonly Language[] | 'all',
  ) => {
    const found = new Set<number>()
    for (const field of paths) {
      const raw = readNested(doc, field.path.split('.'))
      if (field.localized && visibleLocales !== 'all') {
        collectLocalizedMediaIds(raw, visibleLocales, field.rich, found)
      } else {
        collectMediaIds(raw, field.rich, found)
      }
    }
    for (const mediaId of found) addSection(mediaId, section)
  }

  for (const section of mediaCollections) {
    const config = req.payload.config.collections.find((item) => item.slug === section)
    if (!config) continue
    const paths = mediaFieldPaths(config.fields)
    if (!paths.length) continue
    const canReadDrafts = canManage(req.user, section)
    const passes = canReadDrafts && config.versions ? [false, true] : [false]
    for (const draft of passes) {
      let page = 1
      let more = true
      while (more) {
        const result = await req.payload.find({
          collection: section as CollectionSlug,
          draft,
          locale: 'all',
          fallbackLocale: false,
          depth: 0,
          page,
          limit: 100,
          overrideAccess: true,
          req: scanReq,
        })
        for (const doc of result.docs) {
          const record = doc as unknown as Record<string, unknown>
          if (!draft && config.versions) {
            const pub = publishedLanguages(Reflect.get(record, '_status'))
            if (!pub.length) continue
            recordDoc(record, paths, section, pub)
          } else {
            recordDoc(record, paths, section, 'all')
          }
        }
        more = result.hasNextPage
        page += 1
      }
    }
  }

  for (const section of mediaGlobals) {
    const config = req.payload.config.globals.find((item) => item.slug === section)
    if (!config) continue
    const paths = mediaFieldPaths(config.fields)
    if (!paths.length) continue
    const canReadDrafts = canManage(req.user, section)
    const passes = canReadDrafts && config.versions ? [false, true] : [false]
    for (const draft of passes) {
      const doc = await req.payload.findGlobal({
        slug: section as GlobalSlug,
        draft,
        locale: 'all',
        fallbackLocale: false,
        depth: 0,
        overrideAccess: true,
        req: scanReq,
      })
      const record = doc as unknown as Record<string, unknown>
      if (!draft && config.versions) {
        const pub = publishedLanguages(Reflect.get(record, '_status'))
        if (!pub.length) continue
        recordDoc(record, paths, section, pub)
      } else {
        recordDoc(record, paths, section, 'all')
      }
    }
  }

  const ordered = new Map<number, MediaSection[]>()
  for (const [mediaId, sections] of sectionsByMedia) {
    ordered.set(mediaId, mediaSectionOrder.filter((section) => sections.has(section)))
  }
  return ordered
}

export const loadMediaUsedIn: FieldHook = async ({ data, findMany, operation, req }) => {
  if (operation !== 'read' || !findMany || !req.user || req.context.isMediaUsageScan || req.context.isPairRead) {
    return undefined
  }
  const id = parseMediaId(data?.id)
  if (id === null) return undefined
  const existing = req.context.mediaUsageIndex as Promise<Map<number, MediaSection[]>> | undefined
  const pending = existing ?? (req.context.mediaUsageIndex = mediaUsageById(req))
  const index = await pending
  return index.get(id) ?? []
}

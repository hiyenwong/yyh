import type { CollectionBeforeChangeHook, CollectionSlug, Field, GlobalBeforeChangeHook, PayloadRequest } from 'payload'
import { uploadRelationshipsAsUploads } from '../lib/content/upload-relationships'
import { languages, readPath, writePath } from '../lib/content/languages'

type Doc = Record<string, unknown>
type RichPath = { path: string; isLocalized: boolean }

// Rich text inside array rows or blocks is not listed: the site has none.
function richTextPaths(fields: Field[], from = ''): RichPath[] {
  return fields.flatMap((field): RichPath[] => {
    if (field.type === 'tabs') return field.tabs.flatMap((tab) => richTextPaths(tab.fields, ('name' in tab && tab.name) ? `${from}${tab.name}.` : from))
    if (field.type === 'row' || field.type === 'collapsible') return richTextPaths(field.fields, from)
    if (field.type === 'group') return richTextPaths(field.fields, 'name' in field && field.name ? `${from}${field.name}.` : from)
    return field.type === 'richText' && !field.virtual ? [{ path: `${from}${field.name}`, isLocalized: Boolean(field.localized) }] : []
  })
}

type Text = { path: string; value: unknown }

// The texts this save holds, each with its place in the data.
function savedTexts(data: Doc, paths: RichPath[], isEveryLanguage: boolean): Text[] {
  return paths.flatMap(({ path, isLocalized }): Text[] => {
    const value = readPath(data, path)
    if (typeof value !== 'object' || value === null) return []
    // A save of both languages at once holds one text for each.
    if (!isLocalized || !isEveryLanguage) return [{ path, value }]
    return languages.map((language) => ({ path: `${path}.${language}`, value: readPath(data, `${path}.${language}`) }))
  })
}

const fileKey = (slug: string, id: number) => `${slug}:${id}`

// Which of the files the texts point to with a relationship node exist.
async function existingFiles(req: PayloadRequest, texts: unknown[]): Promise<Set<string>> {
  const named = new Map<string, { collection: CollectionSlug; id: number }>()
  for (const text of texts) {
    uploadRelationshipsAsUploads(text, (slug, id) => {
      // The text names the collection, so it can be any word, such as "constructor".
      if (req.payload.collections[slug as CollectionSlug]?.config?.upload) named.set(fileKey(slug, id), { collection: slug as CollectionSlug, id })
      return false
    })
  }
  const found = new Set<string>()
  for (const [key, { collection, id }] of named) {
    if (await req.payload.db.findOne({ collection, where: { id: { equals: id } }, req })) found.add(key)
  }
  return found
}

// Stores a relationship node that points to a file as an upload node, on every save. One that points to
// a file that does not exist stays, so that publishing it is refused. It runs after the check for texts
// someone else changed, which counts the two forms as the same text (sameText).
export const storeFilesAsUploads: CollectionBeforeChangeHook & GlobalBeforeChangeHook = async (args) => {
  const { data, req } = args
  const fields = ('collection' in args ? args.collection?.fields : args.global?.fields) ?? []
  const texts = savedTexts(data, richTextPaths(fields), req.locale === 'all')
  // The other language is checked and saved after this, from the copies the request sent.
  const copies = ['pairSubmitted', 'pairBaseline'].flatMap((key) => {
    const held = req.context[key] as Doc | undefined
    return held ? [{ key, held }] : []
  })
  const found = await existingFiles(req, [...texts.map(({ value }) => value), ...copies.flatMap(({ held }) => Object.values(held))])
  if (!found.size) return data
  const convert = (value: unknown) => uploadRelationshipsAsUploads(value, (slug, id) => found.has(fileKey(slug, id)))

  for (const { key, held } of copies) {
    req.context[key] = Object.fromEntries(Object.entries(held).map(([path, value]) => [path, convert(value)]))
  }
  return texts.reduce<Doc>((result, { path, value }) => {
    const converted = convert(value)
    return converted === value ? result : writePath(result, path, converted)
  }, data)
}

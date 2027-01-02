import type { CollectionBeforeChangeHook, Field, GlobalBeforeChangeHook, PayloadRequest } from 'payload'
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

// Stores a relationship node that points to a file as an upload node, on every save. It runs after the
// check for texts someone else changed, which counts the two forms as the same text (sameText).
export const storeFilesAsUploads: CollectionBeforeChangeHook & GlobalBeforeChangeHook = (args) => {
  const { data, req } = args
  const fields = ('collection' in args ? args.collection?.fields : args.global?.fields) ?? []
  // The text names the collection, so it can be any word, such as "constructor".
  const isUpload = (slug: string) => Boolean(req.payload.collections[slug as keyof PayloadRequest['payload']['collections']]?.config?.upload)
  const convert = (value: unknown) => uploadRelationshipsAsUploads(value, isUpload)

  // The other language is checked and saved after this, from the copies the request sent.
  for (const key of ['pairSubmitted', 'pairBaseline']) {
    const copies = req.context[key] as Doc | undefined
    if (!copies) continue
    req.context[key] = Object.fromEntries(Object.entries(copies).map(([path, value]) => [path, convert(value)]))
  }

  return richTextPaths(fields).reduce<Doc>((result, { path, isLocalized }) => {
    const value = readPath(result, path)
    if (typeof value !== 'object' || value === null) return result
    // A save of both languages at once holds one text for each.
    if (isLocalized && req.locale === 'all') {
      return languages.reduce<Doc>((next, language) => {
        const text = readPath(next, `${path}.${language}`)
        const converted = convert(text)
        return converted === text ? next : writePath(next, `${path}.${language}`, converted)
      }, result)
    }
    const converted = convert(value)
    return converted === value ? result : writePath(result, path, converted)
  }, data)
}

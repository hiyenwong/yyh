import { baselineName, originalName, pairPrefix, sharedBaselineName, sharedBaselinePrefix } from '../../fields/pair-name'
import { plainValue, readPath, writePath } from '../../lib/content/languages'

type Doc = Record<string, unknown>

// The English text the form holds, by the path of the text: { text: "...", "hero.title": "..." }.
// Only groups are walked, as on the server.
export function englishOf(data: Doc, from = ''): Doc {
  return Object.entries(data).reduce<Doc>((found, [key, value]) => {
    if (key.startsWith(pairPrefix)) return { ...found, [`${from}${key.slice(pairPrefix.length)}`]: value ?? null }
    const isGroup = typeof value === 'object' && value !== null && !Array.isArray(value)
    return isGroup ? { ...found, ...englishOf(value as Doc, `${from}${key}.`) } : found
  }, {})
}

// The shared (non-localized) field values the form currently displays at click time, discovered dynamically
// from every `_sbase_*` baseline key so new shared fields are covered without hardcoding.
export function sharedValuesOf(data: Doc, from = ''): Doc {
  return Object.entries(data).reduce<Doc>((found, [key, value]) => {
    if (key.startsWith(sharedBaselinePrefix)) {
      const name = key.slice(sharedBaselinePrefix.length)
      return { ...found, [`${from}${name}`]: plainValue(data[name]) }
    }
    const isGroup = typeof value === 'object' && value !== null && !Array.isArray(value)
    return isGroup ? { ...found, ...sharedValuesOf(value as Doc, `${from}${key}.`) } : found
  }, {})
}

// The body of a request that publishes English alone. The record is read in English there, so the English text is
// the main one: `_orig_` is what the page held when it was opened, which lets the server see a text that someone
// else saved since. The Chinese copy and its baseline are the current Chinese draft, so nothing of it counts as
// changed. Shared-field baselines (`_sbase_*`) carry the values visible on the page before clicking publish, so
// unseen shared-field changes on the server are refused with 409. No plain field is sent.
export function englishPublishBody(opened: Doc, chinese: Doc, shared: Doc = {}): Doc {
  const withLocalized = Object.entries(opened).reduce<Doc>((body, [path, text]) => {
    const parts = path.split('.')
    const leaf = parts.at(-1) ?? path
    const group = parts.slice(0, -1)
    const at = (name: string) => [...group, name].join('.')
    const current = readPath(chinese, path) ?? null
    return [[originalName(leaf), text], [`${pairPrefix}${leaf}`, current], [baselineName(leaf), current]]
      .reduce<Doc>((result, [name, value]) => writePath(result, at(name as string), value), body)
  }, {})
  return Object.entries(shared).reduce<Doc>((body, [path, value]) => {
    const parts = path.split('.')
    const leaf = parts.at(-1) ?? path
    const group = parts.slice(0, -1)
    return writePath(body, [...group, sharedBaselineName(leaf)].join('.'), plainValue(value))
  }, withLocalized)
}

// LanguagePair reads this mark from the saved data of the page, and Payload gives no way to set that data. A request of
// our own that answers with the mark (or without it) writes it there, so the status follows at once.
export function writeUnpublishedMark(saved: Doc | undefined, hasUnpublished: boolean): void {
  if (!saved) return
  if (hasUnpublished) saved._pairUnpublished = true
  else delete saved._pairUnpublished
}

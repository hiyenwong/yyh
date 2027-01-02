import { ValidationError, type AfterErrorHook } from 'payload'

// The edit page holds the Chinese text in the field itself, so the field is labelled "— Chinese"
// (see fields/language-pair.ts). A request for English validates the English text there (HIY-122).
const englishLabels = [[' — Chinese', ' — English'], [' — 中文', ' — 英文']] as const

const inEnglish = (label: string) => englishLabels.reduce((result, [from, to]) => result.endsWith(from) ? `${result.slice(0, -from.length)}${to}` : result, label)

type Entry = { label?: unknown; path?: string }

export const nameValidatedLanguage: AfterErrorHook = ({ error, req, result }) => {
  if (!(error instanceof ValidationError) || req.locale !== 'en' || !result) return
  const renamed = new Map<string, string>()
  const errors = (result.errors as { message: string; data?: { errors?: Entry[] } }[]).map((item) => {
    const entries = item.data?.errors?.map((entry) => {
      // A path of the "_other_" copy already names its own language.
      if (typeof entry.label !== 'string' || entry.path?.includes('_other_') || inEnglish(entry.label) === entry.label) return entry
      renamed.set(entry.label, inEnglish(entry.label))
      return { ...entry, label: inEnglish(entry.label) }
    })
    return entries ? { ...item, data: { ...item.data, errors: entries } } : item
  })
  if (!renamed.size) return
  const message = (text: string) => [...renamed].reduce((next, [from, to]) => next.replaceAll(from, to), text)
  return { response: { ...result, errors: errors.map((item) => ({ ...item, message: message(item.message) })) } }
}

import type { AfterErrorHook } from 'payload'

// The edit page holds the Chinese text in the field itself, so the field is labelled "— Chinese"
// (see fields/language-pair.ts). A request for English validates the English text there (HIY-122).
const englishLabels = [[' — Chinese', ' — English'], [' — 中文', ' — 英文']] as const

const inEnglish = (label: string) => englishLabels.reduce((result, [from, to]) => result.endsWith(from) ? `${result.slice(0, -from.length)}${to}` : result, label)

type Entry = { label?: unknown; path?: string }
type Refusal = { name?: string; message: string; data?: { errors?: Entry[] } }

// A production build holds two copies of Payload, one for the API and one for the pages. When the pages
// set Payload up first, its errors are no instances of the classes the API formats them with, and the
// answer loses their data. So the error is known here by its name, and the answer is built from it.
export const nameValidatedLanguage: AfterErrorHook = ({ error, req, result }) => {
  const { name, message, data } = error as Refusal
  const answered = (result?.errors as Refusal[] | undefined)?.[0]
  // An answer with another message was hidden on purpose.
  if (name !== 'ValidationError' || !data?.errors || answered?.message !== message) return

  const renamed = new Map<string, string>()
  const errors = data.errors.map((entry) => {
    // A path of the "_other_" copy already names its own language.
    if (req.locale !== 'en' || typeof entry.label !== 'string' || entry.path?.includes('_other_') || inEnglish(entry.label) === entry.label) return entry
    renamed.set(entry.label, inEnglish(entry.label))
    return { ...entry, label: inEnglish(entry.label) }
  })
  const text = [...renamed].reduce((next, [from, to]) => next.replaceAll(from, to), message)
  return { response: { ...result, errors: [{ name, message: text, data: { ...data, errors } }] } }
}

// HIY-128: the about page selects quotes. A withdrawn one stops the page from being saved, so the
// withdrawal is confirmed first and the refused save names each quote. Shared by server and admin.
import { adminMessage } from '../../i18n/admin'
import { selectedIds } from './home-selection'
import { asLanguage, otherLanguage, type Language } from './languages'

export const excerptLength = 30

type Texts = Partial<Record<Language, string | null>>

// At most 30 characters including the ellipsis, on one line. Counted by code point, so that no
// character is cut in half.
export function quoteExcerpt(text: unknown): string | undefined {
  const line = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  if (!line) return undefined
  const characters = Array.from(line)
  return characters.length <= excerptLength ? line : `${characters.slice(0, excerptLength - 1).join('')}…`
}

export function quoteName(ui: string, id: number, texts?: Texts): string {
  const language = asLanguage(ui)
  const excerpt = quoteExcerpt(texts?.[language]) ?? quoteExcerpt(texts?.[otherLanguage(language)])
  const number = `quotes #${id}`
  if (!excerpt) return number
  return adminMessage(language, `“${excerpt}” (${number})`, `「${excerpt}」（${number}）`)
}

export function withdrawnMessage(ui: string, names: string[]): string {
  if (names.length === 1) return adminMessage(ui,
    `Quote ${names[0]} is unpublished but still referenced on this page. Remove it from the Quotes field below, or republish it in the Quotes collection.`,
    `金句${names[0]}已被撤回，仍被本页引用。请先在下方「语录」字段移除该条，或到「语录」集合重新发布它。`)
  return [
    adminMessage(ui, 'These quotes are unpublished but still referenced on this page:', '以下金句已被撤回，仍被本页引用：'),
    ...names,
    adminMessage(ui, 'Remove them from the Quotes field below, or republish them in the Quotes collection.', '请先在下方「语录」字段移除这些条目，或到「语录」集合重新发布它们。'),
  ].join('\n')
}

// Which of these records the about page selects.
export function referencedIds(ids: number[], selected: unknown): number[] {
  const held = new Set(selectedIds(selected))
  return [...new Set(ids)].filter((id) => held.has(id))
}

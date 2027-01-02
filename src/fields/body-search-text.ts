import type { CollectionBeforeChangeHook } from 'payload'
import { plainTextOfRichText } from '../lib/content/body-merge'
import { languages } from '../lib/content/languages'

const textOf = (body: unknown): string => plainTextOfRichText(body).trim()

// 搜索文字列：系统从正文自动取纯文字写入，每种语言一份；正文改了它就跟着改，没改就保持原值。
// 富文本列存的是 JSON，直接模糊匹配会命中结构词（如 paragraph），所以检索只查这一列。
export const maintainBodySearchText: CollectionBeforeChangeHook = ({ data, operation, req }) => {
  if (!data) return data
  if (req.locale === 'all') {
    // 整个 body 传 null 时 Payload 保留原正文，搜索文字也随之保持原值。
    if (data.body && typeof data.body === 'object') {
      const body = data.body as Record<string, unknown>
      return { ...data, searchText: Object.fromEntries(languages.filter((language) => language in body).map((language) => [language, textOf(body[language])])) }
    }
    if (operation === 'create') return { ...data, searchText: { en: '', zh: '' } }
  } else {
    if (data.body !== undefined) return { ...data, searchText: textOf(data.body) }
    if (operation === 'create') return { ...data, searchText: '' }
  }
  const next = { ...data }
  delete next.searchText
  return next
}

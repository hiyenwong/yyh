import { isBlank } from './languages'

// 摘要并入正文（后台反馈 A16，HIY-62 DC-003 补充裁决 2 同款规则）：摘要段在前接原正文；
// 摘要与正文开头去空白后一致则不重复放入。原 summary 字段保留一个版本周期，这里只读它。
// 纯函数，无 IO：迁移与表单钩子共用。

type LexicalNode = Record<string, unknown>

function read(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

function isNode(value: unknown): value is LexicalNode {
  return typeof read(value, 'type') === 'string'
}

// 富文本的纯文字：块级节点一行，行内节点（文字、链接、换行）顺序拼接。结构无法辨认时值按空白处理。
const containerTypes = new Set(['root', 'quote', 'list'])

export function plainTextOfRichText(value: unknown): string {
  const root = read(value, 'root')
  if (!isNode(root)) return ''
  const lineOf = (node: unknown): string => {
    if (!isNode(node)) return ''
    if (node.type === 'linebreak') return '\n'
    if (typeof node.text === 'string') return node.text
    const children = read(node, 'children')
    if (!Array.isArray(children)) return ''
    return children.map(lineOf).join('')
  }
  const lines = (node: unknown): string[] => {
    if (!isNode(node)) return []
    const children = read(node, 'children')
    if (!Array.isArray(children)) return []
    if (containerTypes.has(String(node.type))) return children.flatMap(lines)
    return [children.map(lineOf).join('')]
  }
  return (lines(root) as string[]).join('\n').replace(/\n+$/, '')
}

function paragraph(text: string): LexicalNode {
  return {
    type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
    children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
  }
}

// 纯文字转富文本：每行一个段落（与 scripts/lib/import-local-design 的 plainTextBody 同一画法）。
export function plainTextToRichText(text: string): unknown {
  const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim())
  return {
    root: {
      type: 'root', direction: null, format: '', indent: 0, version: 1,
      children: lines.map(paragraph),
    },
  }
}

const stripped = (text: string): string => text.replace(/\s+/g, '')

// 摘要并入正文。摘要为空白时原样返回正文；正文为空白时摘要成为正文；摘要各段与正文开头段落
// 去空白后逐一一致时不重复放入，否则摘要段落排在原正文之前。
export function mergeSummaryIntoBody(summary: unknown, body: unknown): unknown {
  const summaryText = typeof summary === 'string' ? summary : ''
  if (!summaryText.trim()) return body
  if (isBlank(body)) return plainTextToRichText(summaryText)
  const summaryLines = summaryText.split(/\r\n|\r|\n/).filter((line) => line.trim())
  const bodyLines = plainTextOfRichText(body).split('\n')
  const sameOpening = summaryLines.length > 0 && summaryLines.length <= bodyLines.length
    && summaryLines.every((line, index) => stripped(line) === stripped(bodyLines[index]))
  if (sameOpening) return body
  const summaryRoot = plainTextToRichText(summaryText) as { root: LexicalNode }
  const bodyRoot = body as { root: LexicalNode }
  return {
    ...bodyRoot,
    root: { ...bodyRoot.root, children: [...(summaryRoot.root.children as unknown[]), ...(bodyRoot.root.children as unknown[])] },
  }
}

// 卡片、SEO 与搜索摘要：从正文取纯文字。空白正文没有摘要。
export function excerptFromRichText(body: unknown): string | undefined {
  const text = plainTextOfRichText(body).trim()
  return text || undefined
}

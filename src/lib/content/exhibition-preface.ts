type Node = { type: string; text?: string; children?: Node[]; [key: string]: unknown }
type Body = { root: Node & { children: Node[] }; [key: string]: unknown }
const knownNodes = new Set(['root', 'paragraph', 'heading', 'quote', 'list', 'listitem', 'link', 'autolink', 'text', 'linebreak', 'tab', 'upload', 'relationship', 'block', 'inlineBlock', 'horizontalrule', 'table', 'tablerow', 'tablecell'])

function nodeText(node: Node): string {
  return node.text ?? node.children?.map(nodeText).join('') ?? ''
}

function readBody(value: unknown): Body | null {
  if (value == null) return null
  const body = value as Body
  if (!body.root || body.root.type !== 'root' || !Array.isArray(body.root.children)) throw new Error('Unrecognized exhibition body')
  const check = (node: Node): void => {
    if (!node || typeof node.type !== 'string' || (node.text !== undefined && typeof node.text !== 'string') || (node.children !== undefined && !Array.isArray(node.children))) throw new Error('Unrecognized exhibition body node')
    if (!knownNodes.has(node.type)) throw new Error(`Unrecognized exhibition body node type ${node.type}`)
    node.children?.forEach(check)
  }
  check(body.root)
  return body
}

export function prefaceText(value: unknown): string {
  return readBody(value)?.root.children.map(nodeText).join('\n').trim() ?? ''
}

export function mergePreface(summary: unknown, value: unknown): Body | null {
  if (summary != null && typeof summary !== 'string') throw new Error('Unrecognized exhibition summary')
  const body = readBody(value)
  const text = (summary as string | null | undefined)?.trim()
  if (!text) return body
  const normalized = (value: string) => value.replace(/\s+/g, '')
  if (body?.root.children[0] && normalized(nodeText(body.root.children[0])) === normalized(text)) return body
  const paragraph: Node = {
    type: 'paragraph', version: 1, direction: null, format: '', indent: 0,
    children: [{ type: 'text', version: 1, text, detail: 0, format: 0, mode: 'normal', style: '' }],
  }
  return { ...body, root: { type: 'root', version: 1, direction: null, format: '', indent: 0, ...body?.root, children: [paragraph, ...(body?.root.children ?? [])] } }
}

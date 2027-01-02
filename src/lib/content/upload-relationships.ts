import { createHash } from 'node:crypto'

// HIY-122: Payload's relationship node may only point to a collection without files, so one that
// points to media fails every publication. The upload node is the form of that content which Payload
// accepts and the website shows.

type Node = Record<string, unknown> & { type?: unknown; children?: unknown }

// Whether a node that names this file of this collection is to be converted.
export type IsFile = (slug: string, id: number) => boolean

function fileOf(value: unknown): number | undefined {
  const id = typeof value === 'object' && value !== null ? (value as { id?: unknown }).id : value
  return typeof id === 'number' && Number.isSafeInteger(id) ? id : undefined
}

// The same text must always give the same node: the page's copy of a text is compared with the one
// it was opened with, and an ID made at random would make every copy look changed.
const nodeId = (place: string, relationTo: string, value: number) =>
  createHash('sha256').update(`${place}:${relationTo}:${value}`).digest('hex').slice(0, 24)

function convert(node: Node, place: string, isFile: IsFile): Node {
  const { relationTo } = node
  if (node.type === 'relationship' && typeof relationTo === 'string') {
    const value = fileOf(node.value)
    // A node that names no file is left for validation to refuse.
    if (value === undefined || !isFile(relationTo, value)) return node
    return { type: 'upload', version: 3, format: node.format ?? '', id: nodeId(place, relationTo, value), fields: null, relationTo, value }
  }
  if (!Array.isArray(node.children)) return node
  const before = node.children as Node[]
  const children = before.map((child, index) => convert(child, `${place}.${index}`, isFile))
  return children.some((child, index) => child !== before[index]) ? { ...node, children } : node
}

// Returns the value it was given when there is nothing to convert.
export function uploadRelationshipsAsUploads(value: unknown, isFile: IsFile): unknown {
  if (typeof value !== 'object' || value === null) return value
  const { root } = value as { root?: Node }
  if (!root) return value
  const next = convert(root, 'root', isFile)
  return next === root ? value : { ...value, root: next }
}

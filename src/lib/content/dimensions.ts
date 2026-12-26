type Size = { height?: number | null; width?: number | null; depth?: number | null }

/** "height × width × depth cm"; the depth is left out when it is not set, and nothing is shown without height and width. */
export function formatDimensions({ height, width, depth }: Size): string | undefined {
  if (typeof height !== 'number' || typeof width !== 'number') return undefined
  return [height, width, depth || undefined].filter((value) => value !== undefined).join(' × ') + ' cm'
}

import { expect, it } from 'vitest'
import { formatDimensions } from '../../src/lib/content/dimensions'

it('joins height, width and depth', () => {
  expect(formatDimensions({ height: 25, width: 40, depth: 2 })).toBe('25 × 40 × 2 cm')
  expect(formatDimensions({ height: 25.5, width: 40 })).toBe('25.5 × 40 cm')
  expect(formatDimensions({ height: 25, width: 40, depth: null })).toBe('25 × 40 cm')
})

it('shows nothing without both height and width', () => {
  expect(formatDimensions({ height: 25 })).toBeUndefined()
  expect(formatDimensions({ width: 40, depth: 3 })).toBeUndefined()
  expect(formatDimensions({})).toBeUndefined()
})

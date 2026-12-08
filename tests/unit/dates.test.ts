import { expect, it } from 'vitest'
import { deriveYear, validDate } from '../../src/lib/content/dates'

it('checks real dates without discarding month and year precision', () => {
  expect(validDate('2000-02-29', 'day')).toBe(true)
  expect(validDate('1900-02-29', 'day')).toBe(false)
  expect(validDate('1989-01', 'month')).toBe(true)
  expect(validDate('1989-01', 'day')).toBe(false)
  expect(validDate('1989', 'year')).toBe(true)
  expect(deriveYear('1989-01')).toBe(1989)
})

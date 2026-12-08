import { expect, it } from 'vitest'
import { MinuteBudget, publicCsp } from '../../src/lib/http/traffic'

it('applies an independent request budget per client and resets at the minute boundary', () => {
  const budget = new MinuteBudget(2)
  expect(budget.consume('ip-1', 10)).toBe(true)
  expect(budget.consume('ip-1', 15)).toBe(true)
  expect(budget.consume('ip-1', 20)).toBe(false)
  expect(budget.consume('ip-2', 20)).toBe(true)
  expect(budget.consume('ip-1', 60_001)).toBe(true)
})

it('permits only nonce-bearing public scripts', () => {
  const scriptPolicy = publicCsp('request-nonce').split(';').find((item) => item.startsWith('script-src'))
  expect(scriptPolicy).toBe("script-src 'self' 'nonce-request-nonce' 'strict-dynamic'")
})

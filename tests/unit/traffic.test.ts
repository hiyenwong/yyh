import { expect, it, vi } from 'vitest'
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

it('only upgrades insecure requests when the site origin uses HTTPS', () => {
  vi.stubEnv('SITE_URL', 'https://archive.example.test')
  expect(publicCsp('nonce')).toContain('upgrade-insecure-requests')
  vi.stubEnv('SITE_URL', 'http://203.0.113.10/yyh')
  expect(publicCsp('nonce')).not.toContain('upgrade-insecure-requests')
  vi.unstubAllEnvs()
})

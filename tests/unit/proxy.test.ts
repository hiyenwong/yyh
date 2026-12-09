import { NextRequest } from 'next/server'
import { afterEach, expect, it, vi } from 'vitest'
import { proxy } from '../../src/proxy'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function visit(path: string, headers: HeadersInit = {}) {
  return proxy(new NextRequest(`https://archive.example.test${path}`, { headers }))
}

it('issues a distinct CSP nonce for each production document and leaves API and RSC responses unchanged', () => {
  vi.stubEnv('APP_ENV', 'production')
  const first = visit('/en')
  const second = visit('/en')
  const policy = first.headers.get('content-security-policy')
  expect(policy).toMatch(/script-src 'self' 'nonce-[a-zA-Z0-9+/=]+'/)
  expect(policy?.match(/script-src[^;]+/)?.[0]).not.toContain('unsafe-inline')
  expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(policy)
  expect(second.headers.get('content-security-policy')).not.toBe(policy)
  expect(visit('/en/works', { rsc: '1' }).headers.get('content-security-policy')).toBeNull()
  expect(visit('/api/health').headers.get('content-security-policy')).toBeNull()
  vi.stubEnv('APP_ENV', 'test')
  expect(visit('/zh').headers.get('content-security-policy')).toBeNull()
})

it('enforces separate production API and search quotas with a minute reset', async () => {
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('TRUST_REVERSE_PROXY', 'true')
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T00:10:10Z'))
  const first = { 'x-real-ip': '192.0.2.10' }
  for (let request = 0; request < 30; request++) expect(visit('/api/search', first).status).toBe(200)
  const searchLimited = visit('/zh/search', first)
  expect(searchLimited.status).toBe(429)
  expect(searchLimited.headers.get('retry-after')).toBe('50')
  expect(await searchLimited.json()).toEqual({ error: 'Too many requests' })
  for (let request = 30; request < 120; request++) expect(visit('/api/timeline', first).status).toBe(200)
  expect(visit('/api/health', first).status).toBe(429)
  expect(visit('/api/health', { 'x-real-ip': '192.0.2.11' }).status).toBe(200)
  vi.advanceTimersByTime(50_000)
  expect(visit('/api/search', first).status).toBe(200)
})

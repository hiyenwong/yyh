import { afterEach, describe, expect, it, vi } from 'vitest'
import { scopeClientHintHeadersToAdmin, type HeaderRule } from '../../src/lib/http/client-hints'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

const previewRule: HeaderRule = {
  source: '/:locale/preview/:path*',
  headers: [
    { key: 'Cache-Control', value: 'private, no-store' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  ],
}

const payloadCatchAllRule: HeaderRule = {
  source: '/:path*',
  headers: [
    { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
    { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
    { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
    { key: 'X-Powered-By', value: 'Next.js, Payload' },
  ],
}

describe('scopeClientHintHeadersToAdmin', () => {
  it('moves Accept-CH, Critical-CH, and Vary: Sec-CH-Prefers-Color-Scheme to /admin/:path* while preserving other rules and headers', () => {
    const result = scopeClientHintHeadersToAdmin([previewRule, payloadCatchAllRule])

    expect(result).toEqual([
      previewRule,
      {
        source: '/:path*',
        headers: [{ key: 'X-Powered-By', value: 'Next.js, Payload' }],
      },
      {
        source: '/admin/:path*',
        headers: [
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])
  })

  it('preserves unrelated Vary tokens when Vary combines multiple directives', () => {
    const result = scopeClientHintHeadersToAdmin([
      {
        source: '/:path*',
        headers: [
          { key: 'Vary', value: 'Accept-Encoding, Sec-CH-Prefers-Color-Scheme, Accept-Language' },
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])

    expect(result).toEqual([
      {
        source: '/:path*',
        headers: [{ key: 'Vary', value: 'Accept-Encoding, Accept-Language' }],
      },
      {
        source: '/admin/:path*',
        headers: [
          { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])
  })

  it('leaves unrelated Vary headers on non-admin rules without adding an admin rule', () => {
    const rules: HeaderRule[] = [
      previewRule,
      { source: '/api/:path*', headers: [{ key: 'Vary', value: 'Accept-Encoding' }] },
    ]
    expect(scopeClientHintHeadersToAdmin(rules)).toEqual(rules)
  })

  it('prunes rules whose headers array becomes empty after filtering', () => {
    const result = scopeClientHintHeadersToAdmin([
      previewRule,
      {
        source: '/:path*',
        headers: [
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])

    expect(result).toEqual([
      previewRule,
      {
        source: '/admin/:path*',
        headers: [
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])
    expect(result.every((rule) => rule.headers.length > 0)).toBe(true)
  })

  it('retains existing /admin and /admin/* rules untouched while still stripping lookalike prefixes like /administrator', () => {
    const result = scopeClientHintHeadersToAdmin([
      {
        source: '/admin',
        headers: [{ key: 'X-Admin-Root', value: '1' }],
      },
      {
        source: '/administrator/:path*',
        headers: [
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'X-Public-Lookalike', value: '1' },
        ],
      },
      {
        source: '/admin-test/:path*',
        headers: [{ key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' }],
      },
    ])

    expect(result).toEqual([
      {
        source: '/admin',
        headers: [{ key: 'X-Admin-Root', value: '1' }],
      },
      {
        source: '/administrator/:path*',
        headers: [{ key: 'X-Public-Lookalike', value: '1' }],
      },
      {
        source: '/admin/:path*',
        headers: [
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])
  })

  it('deduplicates Client Hints extracted from multiple non-admin rules', () => {
    const result = scopeClientHintHeadersToAdmin([
      {
        source: '/en/:path*',
        headers: [
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'accept-ch', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'vary', value: 'sec-ch-prefers-color-scheme' },
          { key: 'critical-ch', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])

    expect(result).toEqual([
      {
        source: '/admin/:path*',
        headers: [
          { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
          { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        ],
      },
    ])
  })

  it('is idempotent when applied twice', () => {
    const once = scopeClientHintHeadersToAdmin([previewRule, payloadCatchAllRule])
    const twice = scopeClientHintHeadersToAdmin(once)
    expect(twice).toEqual(once)
  })
})

describe('next.config.ts headers integration', () => {
  it.each([
    { label: 'root deployment', siteUrl: 'https://archive.example.test', basePath: '', expectedBasePath: undefined },
    { label: '/yyh subpath deployment', siteUrl: 'https://archive.example.test/yyh', basePath: '/yyh', expectedBasePath: '/yyh' },
    { label: 'explicit empty BASE_PATH overriding SITE_URL path', siteUrl: 'https://archive.example.test/yyh', basePath: '', expectedBasePath: undefined },
  ])('scopes Client Hints to /admin/:path* without manual basePath prefix ($label)', async ({ siteUrl, basePath, expectedBasePath }) => {
    vi.stubEnv('SITE_URL', siteUrl)
    vi.stubEnv('BASE_PATH', basePath)
    vi.resetModules()

    const { default: nextConfig } = await import('../../next.config')
    expect(nextConfig.basePath).toBe(expectedBasePath)
    expect(nextConfig.typescript?.tsconfigPath).toBe('tsconfig.build.json')
    expect(nextConfig.headers).toBeTypeOf('function')

    const rules = await nextConfig.headers!()
    expect(rules.every((rule) => rule.headers.length > 0)).toBe(true)

    const adminRule = rules.find((rule) => rule.source === '/admin/:path*')
    expect(adminRule).toBeDefined()
    expect(adminRule?.headers).toEqual(
      expect.arrayContaining([
        { key: 'Accept-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
        { key: 'Vary', value: 'Sec-CH-Prefers-Color-Scheme' },
        { key: 'Critical-CH', value: 'Sec-CH-Prefers-Color-Scheme' },
      ]),
    )

    // Never manually prepend basePath onto source; Next.js applies basePath automatically.
    expect(rules.some((rule) => rule.source.startsWith('/yyh/'))).toBe(false)

    // No non-admin rule may emit Accept-CH, Critical-CH, or Vary: Sec-CH-Prefers-Color-Scheme.
    for (const rule of rules.filter((r) => r.source !== '/admin/:path*')) {
      for (const header of rule.headers) {
        const lowerKey = header.key.toLowerCase()
        expect(lowerKey).not.toBe('accept-ch')
        expect(lowerKey).not.toBe('critical-ch')
        if (lowerKey === 'vary') {
          expect(header.value.toLowerCase()).not.toContain('sec-ch-prefers-color-scheme')
        }
      }
    }

    // Existing preview security headers remain intact.
    const preview = rules.find((rule) => rule.source === '/:locale/preview/:path*')
    expect(preview?.headers).toEqual(previewRule.headers)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { formAction } from '../../src/lib/content/metadata'

afterEach(() => vi.unstubAllEnvs())
// next.config.ts and scripts/deploy.sh let BASE_PATH override the SITE_URL pathname.

describe('formAction', () => {
  it('keeps the route when the site is served from the root', () => {
    vi.stubEnv('SITE_URL', 'http://localhost:3000')
    expect(formAction('/en/search')).toBe('/en/search')
  })

  it.each(['en', 'zh'])('puts the /yyh base path in front of the %s search route', (locale) => {
    vi.stubEnv('SITE_URL', 'http://203.0.113.10/yyh')
    expect(formAction(`/${locale}/search`)).toBe(`/yyh/${locale}/search`)
  })

  it('ignores a trailing slash on the site URL', () => {
    vi.stubEnv('SITE_URL', 'http://203.0.113.10/yyh/')
    expect(formAction('/zh/works')).toBe('/yyh/zh/works')
  })

  it('adds no prefix when BASE_PATH is empty, even if SITE_URL has a path', () => {
    vi.stubEnv('SITE_URL', 'https://example.test/yyh')
    vi.stubEnv('BASE_PATH', '')
    expect(formAction('/en/search')).toBe('/en/search')
  })

  it('uses a custom BASE_PATH over the SITE_URL path', () => {
    vi.stubEnv('SITE_URL', 'https://example.test/yyh')
    vi.stubEnv('BASE_PATH', '/archive')
    expect(formAction('/zh/search')).toBe('/archive/zh/search')
  })

  it('uses BASE_PATH when SITE_URL has no path', () => {
    vi.stubEnv('SITE_URL', 'https://example.test')
    vi.stubEnv('BASE_PATH', '/archive')
    expect(formAction('/en/works')).toBe('/archive/en/works')
  })
})

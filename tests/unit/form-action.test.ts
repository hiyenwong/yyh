import { afterEach, describe, expect, it, vi } from 'vitest'
import { formAction } from '../../src/lib/content/metadata'

afterEach(() => vi.unstubAllEnvs())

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
})

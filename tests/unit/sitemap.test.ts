import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.doUnmock('../../src/lib/content/archive'); vi.unstubAllEnvs(); vi.resetModules() })

const entry = { type: 'artwork', slug: 'circle' }

async function sitemapFor(env: Record<string, string>) {
  vi.resetModules()
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  vi.stubEnv('SITE_URL', 'https://archive.example.test/yyh')
  vi.doMock('../../src/lib/content/archive', () => ({ getArchive: async () => ({ entries: [entry] }) }))
  return (await import('../../src/app/sitemap')).default()
}

it('lists English addresses only while Chinese is not public', async () => {
  const urls = (await sitemapFor({ APP_ENV: 'production', CONTENT_SOURCE: 'payload' })).map((item) => item.url)
  expect(urls.length).toBeGreaterThan(0)
  expect(urls.every((url) => url.startsWith('https://archive.example.test/yyh/en'))).toBe(true)
  expect(urls.some((url) => url.includes('/zh'))).toBe(false)
})

it('lists both languages in the bilingual test group', async () => {
  const urls = (await sitemapFor({ APP_ENV: 'test', PUBLIC_LOCALES: 'en,zh', CONTENT_SOURCE: 'payload' })).map((item) => item.url)
  expect(urls.some((url) => url.includes('/yyh/zh/'))).toBe(true)
  expect(urls.some((url) => url.includes('/yyh/en/'))).toBe(true)
})

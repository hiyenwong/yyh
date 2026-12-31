import { defineConfig } from '@playwright/test'

// Runs search rate-limit E2E tests against an isolated server with TEST_RATE_LIMIT enabled
// so fixture-image traffic from the main public suite never collides with API/search quotas.
const port = process.env.E2E_PUBLIC_PORT ?? '3102'
const basePath = process.env.E2E_PUBLIC_BASE_PATH ?? ''

export default defineConfig({
  testDir: './tests/e2e/ratelimit',
  outputDir: 'test-results/ratelimit',
  use: { baseURL: `http://127.0.0.1:${port}` },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: `pnpm dev --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}${basePath}/en/search`,
    env: {
      BASE_PATH: basePath,
      APP_ENV: 'test',
      CONTENT_SOURCE: 'fixture',
      PUBLIC_LOCALES: process.env.PUBLIC_LOCALES ?? '',
      TRUST_REVERSE_PROXY: 'true',
      TEST_RATE_LIMIT: 'true',
    },
  },
})

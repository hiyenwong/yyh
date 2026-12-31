import { defineConfig } from '@playwright/test'

// The port can be moved when another run is using it.
const port = process.env.E2E_PUBLIC_PORT ?? '3102'
const basePath = process.env.E2E_PUBLIC_BASE_PATH ?? ''

export default defineConfig({
  testDir: './tests/e2e/public',
  outputDir: 'test-results/public',
  use: { baseURL: process.env.E2E_PUBLIC_BASE_URL ?? `http://127.0.0.1:${port}` },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  // Run against an explicitly started production build for release verification.
  webServer: process.env.E2E_PUBLIC_BASE_URL ? undefined : {
    command: `pnpm dev --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}${basePath}/en/search`,
    env: { BASE_PATH: basePath, APP_ENV: 'test', CONTENT_SOURCE: 'fixture', PUBLIC_LOCALES: process.env.PUBLIC_LOCALES ?? '' },
  },
})

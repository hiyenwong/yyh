import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e/admin',
  workers: 1,
  outputDir: 'test-results/admin',
  use: { baseURL: 'http://127.0.0.1:3101' },
  webServer: {
    command: 'pnpm dev --hostname 127.0.0.1 --port 3101',
    url: 'http://127.0.0.1:3101/api/health',
    env: { APP_ENV: 'test', CONTENT_SOURCE: 'payload' },
  },
})

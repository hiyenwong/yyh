import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { defineConfig } from '@playwright/test'

// 3101 unless E2E_ADMIN_PORT says otherwise, for a machine where that port is taken.
const port = process.env.E2E_ADMIN_PORT ?? '3101'
const siteUrl = `http://127.0.0.1:${port}`

if (!process.env.YYH_ADMIN_TEST_RUN) {
  const directory = resolve('test-results/admin-state')
  mkdirSync(directory, { recursive: true })
  const workspace = mkdtempSync(join(directory, 'run-'))
  // The server health check runs before globalSetup migrates this isolated database.
  new DatabaseSync(join(workspace, 'yyh.db')).close()

  Object.assign(process.env, {
    YYH_ADMIN_TEST_RUN: workspace,
    APP_ENV: 'test',
    CONTENT_SOURCE: 'payload',
    SITE_URL: siteUrl,
    DATABASE_URL: pathToFileURL(join(workspace, 'yyh.db')).href,
    MEDIA_DIR: join(workspace, 'media'),
    PAYLOAD_SECRET: randomBytes(32).toString('hex'),
    PREVIEW_SECRET: randomBytes(32).toString('hex'),
    E2E_ADMIN_PASSWORD: randomBytes(24).toString('hex'),
    E2E_EDITOR_PASSWORD: randomBytes(24).toString('hex'),
  })
}

export default defineConfig({
  testDir: './tests/e2e/admin',
  globalSetup: './tests/e2e/admin/setup.ts',
  workers: 1,
  outputDir: 'test-results/admin',
  use: { baseURL: siteUrl },
  webServer: {
    // A fresh test database does not exist until it is migrated, and /api/health opens the file
    // read-only, so it 503s before that; migrating first is what lets the health gate pass.
    command: `pnpm payload migrate && pnpm dev --hostname 127.0.0.1 --port ${port}`,
    url: `${siteUrl}/api/health`,
    // Lets a developer run the tests against a server they already started (the workaround for
    // the health gate on a fresh, not-yet-migrated database); CI always starts its own.
    reuseExistingServer: !process.env.CI,
  },
})

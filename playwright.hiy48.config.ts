import { defineConfig } from '@playwright/test'
import config from './playwright.admin.config'

// Runs against the actual production build, with the admin suite's isolated DB.
export default defineConfig({
  ...config,
  webServer: { command: `pnpm start --hostname 127.0.0.1 --port ${process.env.E2E_ADMIN_PORT ?? '3101'}`, url: `http://127.0.0.1:${process.env.E2E_ADMIN_PORT ?? '3101'}/api/health` },
})

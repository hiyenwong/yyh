import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'integration',
    include: ['tests/integration/**/*.test.ts'],
    setupFiles: ['tests/setup/integration-db.ts'],
    // Migration tests rebuild a whole SQLite database; CI runners need more than the 5s default.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: ['vitest.unit.config.ts', 'vitest.integration.config.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/{access,collections,fields,globals,lib}/**/*.ts'],
      exclude: ['src/lib/content/prototype.ts'],
      reporter: ['text', 'json-summary', 'html'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
})

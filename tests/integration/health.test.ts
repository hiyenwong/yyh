import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { GET } from '../../src/app/(payload)/api/health/route'

function resolveDatabasePath(databaseUrl: string): string {
  if (databaseUrl.startsWith('file://')) return fileURLToPath(databaseUrl)
  return resolve(databaseUrl.slice('file:'.length))
}

it('returns 200 with ok status when the database file is reachable', async () => {
  const databasePath = resolveDatabasePath(process.env.DATABASE_URL!)
  const db = new DatabaseSync(databasePath)
  db.exec('CREATE TABLE IF NOT EXISTS health_probe (id INTEGER)')
  db.close()

  const response = GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('application/json')
  expect(await response.json()).toEqual({ status: 'ok', database: 'ok' })
})

it('returns 503 when the database file does not exist', async () => {
  vi.stubEnv('DATABASE_URL', 'file:./data/definitely-missing-health-check.db')

  const response = GET()
  expect(response.status).toBe(503)
  expect(response.headers.get('content-type')).toBe('application/json')
  expect(await response.json()).toEqual({
    status: 'error',
    database: 'unavailable',
    reason: 'database check failed',
  })

  vi.unstubAllEnvs()
})

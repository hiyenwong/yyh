import { existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, it, vi } from 'vitest'
import { GET } from '../../src/app/(payload)/api/health/route'

type Client = {
  execute: (sql: string) => Promise<unknown>
  transaction: (mode: 'write') => Promise<{ execute: (sql: string) => Promise<unknown>; commit: () => Promise<void> }>
  close: () => void
}

const adapterRequire = createRequire(createRequire(resolve('package.json')).resolve('@payloadcms/db-sqlite'))
const { createClient } = adapterRequire('@libsql/client') as { createClient: (config: { url: string }) => Client }

function resolveDatabasePath(databaseUrl: string): string {
  if (databaseUrl.startsWith('file://')) return fileURLToPath(databaseUrl)
  return resolve(databaseUrl.slice('file:'.length))
}

// 先记下来：下面的用例会 unstubAllEnvs，之后 DATABASE_URL 就没了。
const workspace = dirname(resolveDatabasePath(process.env.DATABASE_URL!))

it('returns 200 with ok status when the database file is reachable', async () => {
  const databasePath = resolveDatabasePath(process.env.DATABASE_URL!)
  const db = new DatabaseSync(databasePath)
  db.exec('CREATE TABLE IF NOT EXISTS health_probe (id INTEGER)')
  db.close()

  const response = await GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('application/json')
  expect(await response.json()).toEqual({ status: 'ok', database: 'ok' })
})

it('returns 503 when the database file does not exist, without creating it', async () => {
  // 目录必须存在，否则打开本身就会失败，测不出「缺库时误建空库」。
  const missing = join(dirname(resolveDatabasePath(process.env.DATABASE_URL!)), 'definitely-missing-health-check.db')
  vi.stubEnv('DATABASE_URL', pathToFileURL(missing).href)

  const response = await GET()
  expect(response.status).toBe(503)
  expect(response.headers.get('content-type')).toBe('application/json')
  expect(await response.json()).toEqual({
    status: 'error',
    database: 'unavailable',
    reason: 'database check failed',
  })
  expect(existsSync(resolveDatabasePath(process.env.DATABASE_URL!))).toBe(false)

  vi.unstubAllEnvs()
})

it('returns 503 when the file is not a SQLite database', async () => {
  const path = join(workspace, 'health-not-a-database.db')
  writeFileSync(path, 'x'.repeat(8192))
  vi.stubEnv('DATABASE_URL', pathToFileURL(path).href)

  expect((await GET()).status).toBe(503)

  vi.unstubAllEnvs()
})

// 探测连接是复用的：一次 SQLITE_BUSY 不能让它从此一直报 503。
it('recovers once a lock that made it fail is released', async () => {
  const path = join(workspace, 'health-locked.db')
  vi.stubEnv('DATABASE_URL', pathToFileURL(path).href)
  const holder = createClient({ url: pathToFileURL(path).href })
  await holder.execute('CREATE TABLE t (id INTEGER)')
  expect((await GET()).status).toBe(200)

  const transaction = await holder.transaction('write')
  await holder.execute('SELECT 1')
  await transaction.execute('PRAGMA cache_size = 0')
  for (let row = 0; row < 200; row += 1) await transaction.execute('INSERT INTO t VALUES (randomblob(4000))')
  expect((await GET()).status).toBe(503)

  await transaction.commit()
  expect((await GET()).status).toBe(200)
  holder.close()
  vi.unstubAllEnvs()
})

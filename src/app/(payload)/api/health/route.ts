import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function resolveDatabasePath(databaseUrl: string): string {
  if (databaseUrl.startsWith('file://')) return fileURLToPath(databaseUrl)
  return resolve(databaseUrl.slice('file:'.length))
}

export function GET(): Response {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    return Response.json({ status: 'error', database: 'unavailable', reason: 'DATABASE_URL is not set' }, { status: 503 })
  }
  try {
    const db = new DatabaseSync(resolveDatabasePath(databaseUrl), { readOnly: true })
    try {
      db.prepare('SELECT 1').get()
    } finally {
      db.close()
    }
    return Response.json({ status: 'ok', database: 'ok' })
  } catch {
    return Response.json({ status: 'error', database: 'unavailable', reason: 'database check failed' }, { status: 503 })
  }
}

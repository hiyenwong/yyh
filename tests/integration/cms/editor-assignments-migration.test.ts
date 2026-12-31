import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Migration, Payload } from 'payload'
import { migrations as registered } from '../../../src/migrations'
import { canManageAny } from '../../../src/access/collection-keys'
import { getPayloadClient } from '../../../src/lib/payload/server'

let cms: Payload
const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('editor_content_assignments'))
const run = (text: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(text))
const rows = (text: string) => (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(text))
beforeAll(async () => { cms = await getPayloadClient() })
afterAll(async () => { await cms?.destroy() })

it('adds only an empty child table, preserves legacy user rows, and rolls back without modifying them', async () => {
  await cms.db.migrate({ migrations: [...migrations.slice(0, position), ...migrations.slice(position + 1)] })
  await run("INSERT INTO users (id, email, role, hash, salt) VALUES (101, 'legacy-editor@example.test', 'editor', 'existing-hash', 'existing-salt'), (102, 'legacy-admin@example.test', 'admin', 'admin-hash', 'admin-salt')")
  const before = await rows('SELECT * FROM users ORDER BY id')
  await cms.db.migrate()
  expect(await rows('SELECT * FROM users ORDER BY id')).toEqual(before)
  expect(await rows('SELECT * FROM users_assigned_collections')).toEqual([])
  const editor = await cms.findByID({ collection: 'users', id: 101 })
  const admin = await cms.findByID({ collection: 'users', id: 102 })
  expect(editor.assignedCollections).toEqual([])
  expect(canManageAny(editor)).toBe(false)
  expect(canManageAny(admin)).toBe(true)
  await cms.db.migrateDown()
  expect(await rows('SELECT * FROM users ORDER BY id')).toEqual(before)
  expect(await rows("SELECT name FROM sqlite_master WHERE type='table' AND name='users_assigned_collections'")).toEqual([])
  expect(await rows('PRAGMA foreign_key_check')).toEqual([])
})

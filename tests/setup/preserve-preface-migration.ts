import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import type { Payload } from 'payload'

// Historical migration suites exercise their own reversible batch. HIY-62 is forward-only on
// populated catalogues (recovery restores a complete backup), so keep it outside that batch.
// Rename this marker only in the isolated test DB: Payload chooses the next batch from the
// lexicographically last name, which must remain the historical migration under test.
export async function preservePrefaceMigration(cms: Payload) {
  await (cms.db as unknown as SQLiteAdapter).drizzle.run(sql`UPDATE payload_migrations SET batch = 0, name = '00000000_preserved_exhibition_preface' WHERE name = '20261230_002700_exhibition_preface'`)
}

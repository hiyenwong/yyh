import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Migration, Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { encryptSecret } from '../../../src/lib/mfa/crypto'
import { hashPassword } from '../../../src/lib/mfa/password'
import { hashRecoveryCode } from '../../../src/lib/mfa/recovery'
import { EMAIL_SETTINGS_GLOBAL_SLUG } from '../../../src/lib/http/admin-routes'
import { migrations as registered } from '../../../src/migrations'

const migrations = registered as Migration[]
const position = migrations.findIndex(({ name }) => name.endsWith('hiy9_mfa_email'))

const MFA_USER_COLUMNS = [
  'totp_enabled',
  'mfa_enrolled_at',
  'totp_secret',
  'totp_pending_secret',
  'totp_last_step',
  'recovery_codes',
  'session_epoch',
] as const

describe('HIY-9 SQLite migration reversibility (up / down / re-up)', () => {
  let cms: Payload

  const run = (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))
  const rows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

  const userColumns = async (): Promise<string[]> => {
    const info = await rows('PRAGMA table_info("users")')
    return info.map((column) => String(column.name))
  }

  const hasTable = async (tableName: string): Promise<boolean> => {
    const result = await rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${tableName}'`)
    return result.length > 0
  }

  beforeAll(async () => {
    cms = await getPayloadClient()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('adds email_settings and all 7 MFA columns including mfa_enrolled_at, rolls back cleanly, and re-applies cleanly', async () => {
    expect(position).toBeGreaterThan(0)

    // Migrate to the exact schema immediately before HIY-9.
    await cms.db.migrate({ migrations: migrations.slice(0, position) })
    expect(await hasTable('email_settings')).toBe(false)
    const beforeColumns = await userColumns()
    for (const column of MFA_USER_COLUMNS) {
      expect(beforeColumns).not.toContain(column)
    }

    // Seed a pre-existing admin account before HIY-9 runs.
    const { hash, salt } = hashPassword('existing-admin-pass-12345')
    await run(`INSERT INTO users (id, email, role, hash, salt) VALUES (1, 'legacy@example.test', 'admin', '${hash}', '${salt}')`)

    // Apply HIY-9 migration (up).
    await cms.db.migrate()
    expect(await hasTable('email_settings')).toBe(true)
    const afterUpColumns = await userColumns()
    for (const column of MFA_USER_COLUMNS) {
      expect(afterUpColumns).toContain(column)
    }

    // Write MFA enrollment state (including mfaEnrolledAt) and email settings through Payload.
    const enrolledAt = '2026-12-30T14:00:00.000Z'
    await cms.db.updateOne({
      collection: 'users',
      where: { id: { equals: 1 } },
      data: {
        totpEnabled: true,
        mfaEnrolledAt: enrolledAt,
        totpSecret: encryptSecret('JBSWY3DPEHPK3PXP'),
        totpLastStep: 58000000,
        recoveryCodes: JSON.stringify([hashRecoveryCode('ABCDE-FGHJK')]),
        sessionEpoch: 2,
      },
    })
    await cms.updateGlobal({
      slug: EMAIL_SETTINGS_GLOBAL_SLUG,
      data: {
        enabled: true,
        provider: 'resend',
        host: 'smtp.resend.com',
        port: 465,
        security: 'tls',
        username: 'resend',
        passwordEncrypted: encryptSecret('re_test_key'),
        passwordConfigured: true,
        fromAddress: 'noreply@example.test',
      },
      overrideAccess: true,
    })

    const storedUser = await rows(`SELECT email, totp_enabled, mfa_enrolled_at, session_epoch FROM users WHERE id = 1`)
    expect(storedUser).toEqual([
      { email: 'legacy@example.test', totp_enabled: 1, mfa_enrolled_at: enrolledAt, session_epoch: 2 },
    ])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // Roll back only the HIY-9 batch (down).
    await cms.db.migrateDown()
    expect(await hasTable('email_settings')).toBe(false)
    const afterDownColumns = await userColumns()
    for (const column of MFA_USER_COLUMNS) {
      expect(afterDownColumns).not.toContain(column)
    }

    // Pre-existing user row and credentials survive the rollback intact.
    const preserved = await rows(`SELECT id, email, role, hash, salt FROM users WHERE id = 1`)
    expect(preserved).toEqual([{ id: 1, email: 'legacy@example.test', role: 'admin', hash, salt }])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])

    // Re-apply HIY-9 migration cleanly to verify idempotent re-run.
    await cms.db.migrate()
    expect(await hasTable('email_settings')).toBe(true)
    const afterReUpColumns = await userColumns()
    for (const column of MFA_USER_COLUMNS) {
      expect(afterReUpColumns).toContain(column)
    }
    const reappliedUser = await rows(`SELECT email, totp_enabled, mfa_enrolled_at FROM users WHERE id = 1`)
    expect(reappliedUser).toEqual([{ email: 'legacy@example.test', totp_enabled: 0, mfa_enrolled_at: null }])
    expect(await rows('PRAGMA foreign_key_check')).toEqual([])
  })
})

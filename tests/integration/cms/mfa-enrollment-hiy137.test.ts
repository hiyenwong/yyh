import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payload, PayloadRequest } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { enrollBeginEndpoint, enrollVerifyEndpoint } from '../../../src/lib/mfa/endpoints'
import { resetRateLimitsForTests } from '../../../src/lib/mfa/rate-limit'
import { resetConsumedMfaTokensForTests, signMfaToken } from '../../../src/lib/mfa/token'
import { totp } from '../../../src/lib/mfa/totp'
import { beginTotpEnrollment, createUserWithPassword, findUserByEmail, issueSessionToken, type MfaUser } from '../../../src/lib/mfa/users'
import { createEnrolledMfaUser } from '../../setup/mfa-test-auth'
import { previousStepTotp } from '../../setup/totp-step'

function request(payload: Payload, headers: Record<string, string>, body?: Record<string, unknown>, user: unknown = null): PayloadRequest {
  const requestHeaders = new Headers(headers)
  if (body !== undefined) requestHeaders.set('content-type', 'application/json')
  const webRequest = new Request('http://localhost:3000/api/users/mfa/test', {
    method: body === undefined ? 'GET' : 'POST',
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return Object.assign(webRequest, { payload, user: user as PayloadRequest['user'] }) as unknown as PayloadRequest
}

const enrollHeader = (user: MfaUser) => ({ Authorization: `MFA ${signMfaToken('mfa-enroll', user.id, 600)}` })

const wrongCode = (secret: string) => {
  const live = new Set([-1, 0, 1, 2].map((offset) => totp(secret, Date.now() + offset * 30_000)))
  return ['000000', '111111', '222222', '333333', '444444'].find((code) => !live.has(code))!
}

describe('HIY-137 MFA enrollment: token-only channel and error attribution', () => {
  let cms: Payload
  let sequence = 0

  const run = async (statement: string) => (cms.db as unknown as SQLiteAdapter).drizzle.run(sql.raw(statement))

  const newAccount = async () => {
    sequence += 1
    return createUserWithPassword(cms, { email: `hiy137-${sequence}@example.test`, password: 'hiy137-password-1234', role: 'editor' })
  }

  const pendingAccount = async () => {
    const user = await newAccount()
    const { secret } = await beginTotpEnrollment(cms, user.id)
    return { user, secret }
  }

  const reload = async (user: MfaUser) => (await findUserByEmail(cms, user.email))!

  const verify = (user: MfaUser, code: string) => enrollVerifyEndpoint(request(cms, enrollHeader(user), { code }))

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
  })

  beforeEach(() => {
    resetRateLimitsForTests()
    resetConsumedMfaTokensForTests()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  describe('session cookie channel is gone', () => {
    it('refuses enroll-begin and enroll-verify for a signed-in, already enrolled user and changes nothing', async () => {
      const account = await createEnrolledMfaUser(cms, { email: 'hiy137-session@example.test', password: 'hiy137-password-1234', role: 'admin' })
      const before = await reload(account.user)
      const session = issueSessionToken(cms, before)
      const headers = { Cookie: `payload-token=${session}` }
      const signedIn = { id: before.id, role: 'admin' }

      const begin = await enrollBeginEndpoint(request(cms, headers, undefined, signedIn))
      const confirm = await enrollVerifyEndpoint(request(cms, headers, { code: totp(account.secret, Date.now()) }, signedIn))

      expect([begin.status, confirm.status]).toEqual([401, 401])
      expect(await begin.json()).toEqual({ error: 'UNAUTHENTICATED' })
      expect(await confirm.json()).toEqual({ error: 'UNAUTHENTICATED' })
      const after = await reload(account.user)
      expect(after.totpPendingSecret).toBeNull()
      expect(after.totpSecret).toBe(before.totpSecret)
      expect(after.recoveryCodes).toBe(before.recoveryCodes)
    })

    it('refuses a session token presented as an enrollment token', async () => {
      const user = await newAccount()
      const headers = { Authorization: `MFA ${signMfaToken('session', user.id, 600)}` }

      const begin = await enrollBeginEndpoint(request(cms, headers))

      expect(begin.status).toBe(401)
      expect((await reload(user)).totpPendingSecret).toBeFalsy()
    })
  })

  describe('enroll-verify error attribution', () => {
    it('counts a wrong code as INVALID_CODE and locks on the fifth', async () => {
      const { user, secret } = await pendingAccount()
      const statuses: number[] = []
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const response = await verify(user, wrongCode(secret))
        statuses.push(response.status)
        expect(await response.json()).toEqual({ error: 'INVALID_CODE' })
      }
      const fifth = await verify(user, wrongCode(secret))

      expect(statuses).toEqual([400, 400, 400, 400])
      expect(fifth.status).toBe(429)
      expect(await fifth.json()).toMatchObject({ error: 'RATE_LIMITED' })
    })

    it('answers NO_PENDING_ENROLLMENT without counting it when there is no pending secret', async () => {
      const user = await newAccount()
      for (let attempt = 0; attempt < 7; attempt += 1) {
        const response = await verify(user, '123456')
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ error: 'NO_PENDING_ENROLLMENT' })
      }
    })

    it('answers 500, logs and does not count when the database write fails', async () => {
      const { user, secret } = await pendingAccount()
      const log = vi.spyOn(cms.logger, 'error')
      await run(`CREATE TRIGGER hiy137_block BEFORE UPDATE ON users WHEN OLD.id = ${Number(user.id)} BEGIN SELECT RAISE(ABORT, 'hiy137 write blocked'); END`)
      try {
        for (let attempt = 0; attempt < 7; attempt += 1) {
          const response = await verify(user, totp(secret, Date.now()))
          expect(response.status).toBe(500)
          expect(await response.json()).toEqual({ error: 'ENROLL_FAILED' })
        }
        expect(log).toHaveBeenCalledTimes(7)
        expect(log.mock.calls[0][0]).toMatchObject({ err: expect.any(Error), userId: user.id })
        // The failed UPDATE carries the encrypted secret and recovery hashes as parameters;
        // the log keeps the cause and none of them.
        const logged = (log.mock.calls[0][0] as unknown as { err: Error }).err
        const printed = `${logged.message}\n${logged.stack}\n${JSON.stringify(logged)}`
        expect(printed).toContain('hiy137 write blocked')
        expect(printed).not.toMatch(/params|Failed query|v1\./)
      } finally {
        log.mockRestore()
        await run('DROP TRIGGER hiy137_block')
      }

      // The fault cleared: the same enrollment succeeds at once, with no lock left behind.
      const recovered = await verify(user, await previousStepTotp(secret))
      expect(recovered.status).toBe(200)
    })

    it('answers 500 when the pending secret cannot be decrypted', async () => {
      const { user } = await pendingAccount()
      await cms.db.updateOne({ collection: 'users', where: { id: { equals: user.id } }, data: { totpPendingSecret: 'v1.not.a.ciphertext' } })

      const response = await verify(user, '123456')

      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({ error: 'ENROLL_FAILED' })
    })

    it('answers 500, not an expired session or a missing enrollment, when the account lookup fails', async () => {
      const { user, secret } = await pendingAccount()
      const findByID = cms.findByID.bind(cms)
      for (const failingCall of [1, 2]) {
        let calls = 0
        const lookup = vi.spyOn(cms, 'findByID').mockImplementation((async (args: Parameters<Payload['findByID']>[0]) => {
          calls += 1
          if (calls === failingCall) throw new Error('SQLITE_BUSY: database is locked')
          return findByID(args)
        }) as unknown as Payload['findByID'])
        try {
          const response = await verify(user, totp(secret, Date.now()))
          expect(response.status).toBe(500)
          expect(await response.json()).toEqual({ error: 'ENROLL_FAILED' })
        } finally {
          lookup.mockRestore()
        }
      }
    })

    it('still hands out the recovery codes and a session when nothing can be read after the write', async () => {
      const { user, secret } = await pendingAccount()
      const code = await previousStepTotp(secret)
      const findByID = cms.findByID.bind(cms)
      let calls = 0
      const lookup = vi.spyOn(cms, 'findByID').mockImplementation((async (args: Parameters<Payload['findByID']>[0]) => {
        calls += 1
        if (calls > 2) throw new Error('SQLITE_BUSY: database is locked')
        return findByID(args)
      }) as unknown as Payload['findByID'])
      try {
        const response = await verify(user, code)
        expect(response.status).toBe(200)
        expect(((await response.json()) as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(10)
        expect(response.headers.get('set-cookie')).toContain('payload-token=')
      } finally {
        lookup.mockRestore()
      }
    })
  })
})

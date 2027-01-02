import { sql, type SQLiteAdapter } from '@payloadcms/db-sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payload, PayloadRequest } from 'payload'
import { Users } from '../../../src/collections/Users'
import { getPayloadClient } from '../../../src/lib/payload/server'
import {
  enrollBeginEndpoint,
  enrollVerifyEndpoint,
  loginEndpoint,
  logoutEndpoint,
  passwordResetEndpoint,
  resetMfaEndpoint,
  statusEndpoint,
  verifyEndpoint,
} from '../../../src/lib/mfa/endpoints'
import { resetRateLimitsForTests } from '../../../src/lib/mfa/rate-limit'
import { mfaSessionStrategy } from '../../../src/lib/mfa/strategy'
import { resetConsumedMfaTokensForTests, signMfaToken } from '../../../src/lib/mfa/token'
import { totp } from '../../../src/lib/mfa/totp'
import { createUserWithPassword, findUserByEmail, type MfaUser } from '../../../src/lib/mfa/users'
import { previousStepTotp } from '../../setup/totp-step'

const SECRET_USER_FIELDS = ['totpSecret', 'totpPendingSecret', 'totpLastStep', 'recoveryCodes', 'sessionEpoch', 'hash', 'salt'] as const

function jsonRequest(
  payload: Payload,
  options: {
    method?: string
    path?: string
    body?: Record<string, unknown>
    headers?: Record<string, string>
    user?: Record<string, unknown> | null
  } = {},
): PayloadRequest {
  const { method = 'POST', path = '/api/users/mfa/test', body, headers = {}, user = null } = options
  const requestHeaders = new Headers(headers)
  if (body !== undefined && !requestHeaders.has('content-type')) {
    requestHeaders.set('content-type', 'application/json')
  }
  const webRequest = new Request(`http://localhost:3000${path}`, {
    method,
    headers: requestHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return Object.assign(webRequest, {
    payload,
    user: user as PayloadRequest['user'],
    // Intentionally omit req.data so handlers must parse via readJsonBody -> req.json().
  }) as unknown as PayloadRequest
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? ''
  const match = setCookie.match(/payload-token=([^;]+)/)
  if (!match) throw new Error(`Expected payload-token Set-Cookie, got: ${setCookie}`)
  return match[1]
}

describe('HIY-9 MFA backend integration & hardening', () => {
  let cms: Payload
  let adminUser: MfaUser
  let editorUser: MfaUser
  let adminSecret = ''
  let adminRecoveryCodes: string[] = []
  let editorSecret = ''

  const rawRows = async (statement: string) =>
    (await (cms.db as unknown as SQLiteAdapter).drizzle.all(sql.raw(statement))) as Record<string, unknown>[]

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
    adminUser = await createUserWithPassword(cms, {
      email: 'mfa-admin@example.test',
      password: 'initial-admin-password-1234',
      role: 'admin',
    })
    editorUser = await createUserWithPassword(cms, {
      email: 'mfa-editor@example.test',
      password: 'initial-editor-password-1234',
      role: 'editor',
    })
  })

  beforeEach(() => {
    resetRateLimitsForTests()
    resetConsumedMfaTokensForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
    delete process.env.TRUST_REVERSE_PROXY
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('enforces first-login mandatory enrollment via JSON requests, records mfaEnrolledAt, and stores only ciphertext/hashes', async () => {
    const loginRes = await loginEndpoint(
      jsonRequest(cms, { body: { email: adminUser.email, password: 'initial-admin-password-1234' } }),
    )
    expect(loginRes.status).toBe(200)
    expect(loginRes.headers.get('set-cookie')).toBeNull()
    const loginBody = (await loginRes.json()) as { mfaRequired: boolean; enrollmentToken: string }
    expect(loginBody.mfaRequired).toBe(false)
    expect(typeof loginBody.enrollmentToken).toBe('string')

    // Hard server-side enforcement: enrollmentToken cannot authenticate as a session.
    const rejectedEnroll = await mfaSessionStrategy.authenticate({
      headers: new Headers({ Cookie: `payload-token=${loginBody.enrollmentToken}`, Host: 'localhost:3000' }),
      payload: cms,
      req: { method: 'GET' } as never,
    })
    expect(rejectedEnroll).toEqual({ user: null })

    const beginRes = await enrollBeginEndpoint(
      jsonRequest(cms, { method: 'GET', headers: { Authorization: `MFA ${loginBody.enrollmentToken}` } }),
    )
    expect(beginRes.status).toBe(200)
    const beginBody = (await beginRes.json()) as { secret: string; otpauthUri: string; qrDataUrl: string }
    adminSecret = beginBody.secret
    expect(beginBody.otpauthUri).toContain('otpauth://totp/')
    expect(beginBody.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true)

    const verifyRes = await enrollVerifyEndpoint(
      jsonRequest(cms, {
        headers: { Authorization: `MFA ${loginBody.enrollmentToken}` },
        body: { code: await previousStepTotp(adminSecret) },
      }),
    )
    expect(verifyRes.status).toBe(200)
    const verifyBody = (await verifyRes.json()) as { ok: boolean; recoveryCodes: string[] }
    expect(verifyBody.ok).toBe(true)
    expect(verifyBody.recoveryCodes).toHaveLength(10)
    adminRecoveryCodes = verifyBody.recoveryCodes
    const sessionCookie = extractSessionCookie(verifyRes)

    // Verify raw SQLite storage: encrypted secret, 128-bit salted recovery hashes, and mfa_enrolled_at set.
    const [dbRow] = await rawRows(
      `SELECT totp_enabled, mfa_enrolled_at, totp_secret, totp_pending_secret, recovery_codes FROM users WHERE email = '${adminUser.email}'`,
    )
    expect(dbRow.totp_enabled).toBe(1)
    expect(typeof dbRow.mfa_enrolled_at).toBe('string')
    expect(Number.isNaN(Date.parse(String(dbRow.mfa_enrolled_at)))).toBe(false)
    expect(String(dbRow.totp_secret).startsWith('v1.')).toBe(true)
    expect(String(dbRow.totp_secret)).not.toContain(adminSecret)
    expect(dbRow.totp_pending_secret).toBeNull()
    const storedHashes = JSON.parse(String(dbRow.recovery_codes)) as string[]
    expect(storedHashes).toHaveLength(10)
    for (const hash of storedHashes) {
      expect(hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/)
      expect(hash).not.toContain(adminRecoveryCodes[0].slice(0, 5))
    }

    // Same-origin safe GET cookie fallback authenticates the session and strips secret fields.
    const authed = await mfaSessionStrategy.authenticate({
      headers: new Headers({ Cookie: `payload-token=${sessionCookie}`, Host: 'localhost:3000' }),
      payload: cms,
      req: { method: 'GET' } as never,
    })
    expect(authed.user?.email).toBe(adminUser.email)
    const authedRecord = authed.user as unknown as Record<string, unknown>
    for (const field of SECRET_USER_FIELDS) {
      expect(authedRecord[field]).toBeUndefined()
    }
  })

  it('exposes totpEnabled and mfaEnrolledAt to admins only and never echoes secret/hash fields via API', async () => {
    const enrolledAdmin = (await findUserByEmail(cms, adminUser.email))!
    const foundAsAdmin = await cms.find({
      collection: 'users',
      where: { email: { equals: adminUser.email } },
      overrideAccess: false,
      user: { ...enrolledAdmin, collection: 'users' } as never,
    })
    expect(foundAsAdmin.docs).toHaveLength(1)
    const doc = foundAsAdmin.docs[0] as unknown as Record<string, unknown>
    expect(doc.totpEnabled).toBe(true)
    expect(typeof doc.mfaEnrolledAt).toBe('string')
    for (const field of SECRET_USER_FIELDS) {
      expect(doc[field]).toBeUndefined()
    }

    // Field-level read access for totpEnabled and mfaEnrolledAt strictly requires admin role.
    const totpEnabledField = Users.fields.find((field) => 'name' in field && field.name === 'totpEnabled')
    const mfaEnrolledAtField = Users.fields.find((field) => 'name' in field && field.name === 'mfaEnrolledAt')
    expect(totpEnabledField && 'access' in totpEnabledField).toBe(true)
    expect(mfaEnrolledAtField && 'access' in mfaEnrolledAtField).toBe(true)
    const totpRead = (totpEnabledField as { access: { read: (args: { req: PayloadRequest }) => boolean } }).access.read
    const enrolledAtRead = (mfaEnrolledAtField as { access: { read: (args: { req: PayloadRequest }) => boolean } }).access.read

    expect(totpRead({ req: jsonRequest(cms, { user: { id: adminUser.id, role: 'admin' } }) })).toBe(true)
    expect(totpRead({ req: jsonRequest(cms, { user: { id: editorUser.id, role: 'editor' } }) })).toBe(false)
    expect(totpRead({ req: jsonRequest(cms, { user: null }) })).toBe(false)

    expect(enrolledAtRead({ req: jsonRequest(cms, { user: { id: adminUser.id, role: 'admin' } }) })).toBe(true)
    expect(enrolledAtRead({ req: jsonRequest(cms, { user: { id: editorUser.id, role: 'editor' } }) })).toBe(false)
    expect(enrolledAtRead({ req: jsonRequest(cms, { user: null }) })).toBe(false)
  })

  it('keeps challenge usable after a wrong code, consumes it on success, and rejects replay', async () => {
    const loginRes = await loginEndpoint(
      jsonRequest(cms, { body: { email: adminUser.email, password: 'initial-admin-password-1234' } }),
    )
    expect(loginRes.status).toBe(200)
    const { mfaRequired, challenge } = (await loginRes.json()) as { mfaRequired: boolean; challenge: string }
    expect(mfaRequired).toBe(true)

    // Challenge token itself is rejected as a session token.
    await expect(
      mfaSessionStrategy.authenticate({
        headers: new Headers({ Authorization: `JWT ${challenge}` }),
        payload: cms,
      }),
    ).resolves.toEqual({ user: null })

    // Wrong 6-digit code returns 401 INVALID_CODE without consuming the challenge.
    const wrongRes = await verifyEndpoint(jsonRequest(cms, { body: { challenge, code: '000000' } }))
    expect(wrongRes.status).toBe(401)
    expect(await wrongRes.json()).toEqual({ error: 'INVALID_CODE' })

    // Valid TOTP code using the SAME challenge succeeds (current step > enrollment's previous step).
    const currentCode = totp(adminSecret, Date.now())
    const okRes = await verifyEndpoint(jsonRequest(cms, { body: { challenge, code: currentCode } }))
    expect(okRes.status).toBe(200)
    expect(await okRes.json()).toEqual({ ok: true })
    const sessionToken = extractSessionCookie(okRes)

    // Reusing the now-consumed challenge fails with INVALID_CHALLENGE.
    const replayChallengeRes = await verifyEndpoint(
      jsonRequest(cms, { body: { challenge, code: adminRecoveryCodes[0] } }),
    )
    expect(replayChallengeRes.status).toBe(401)
    expect(await replayChallengeRes.json()).toEqual({ error: 'INVALID_CHALLENGE' })

    // Replaying the same TOTP step on a fresh challenge is rejected by monotonic anti-replay.
    const login2 = await loginEndpoint(
      jsonRequest(cms, { body: { email: adminUser.email, password: 'initial-admin-password-1234' } }),
    )
    const { challenge: challenge2 } = (await login2.json()) as { challenge: string }
    const replayTotpRes = await verifyEndpoint(jsonRequest(cms, { body: { challenge: challenge2, code: currentCode } }))
    expect(replayTotpRes.status).toBe(401)
    expect(await replayTotpRes.json()).toEqual({ error: 'INVALID_CODE' })

    // Recovery code works once on challenge2, then is rejected on second use.
    const recoveryOk = await verifyEndpoint(
      jsonRequest(cms, { body: { challenge: challenge2, code: adminRecoveryCodes[0] } }),
    )
    expect(recoveryOk.status).toBe(200)

    const authed = await mfaSessionStrategy.authenticate({
      headers: new Headers({ Authorization: `JWT ${sessionToken}` }),
      payload: cms,
    })
    const statusRes = await statusEndpoint(
      jsonRequest(cms, { method: 'GET', user: authed.user as unknown as Record<string, unknown> }),
    )
    expect(statusRes.status).toBe(200)
    expect(await statusRes.json()).toEqual({ totpEnabled: true, recoveryCodesRemaining: 9 })

    const login3 = await loginEndpoint(
      jsonRequest(cms, { body: { email: adminUser.email, password: 'initial-admin-password-1234' } }),
    )
    const { challenge: challenge3 } = (await login3.json()) as { challenge: string }
    const recoveryReplay = await verifyEndpoint(
      jsonRequest(cms, { body: { challenge: challenge3, code: adminRecoveryCodes[0] } }),
    )
    expect(recoveryReplay.status).toBe(401)
    expect(await recoveryReplay.json()).toEqual({ error: 'INVALID_CODE' })

    const logoutRes = await logoutEndpoint(jsonRequest(cms, { method: 'POST' }))
    expect(logoutRes.status).toBe(200)
    expect(logoutRes.headers.get('set-cookie')).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT')
  })

  it('prevents account enumeration on password reset, invalidates old sessions, and enforces admin-only MFA reset', async () => {
    // Enroll editor first so we can test admin reset on editor.
    const editorLogin = await loginEndpoint(
      jsonRequest(cms, { body: { email: editorUser.email, password: 'initial-editor-password-1234' } }),
    )
    const { enrollmentToken } = (await editorLogin.json()) as { enrollmentToken: string }
    const editorBegin = await enrollBeginEndpoint(
      jsonRequest(cms, { method: 'GET', headers: { Authorization: `MFA ${enrollmentToken}` } }),
    )
    editorSecret = ((await editorBegin.json()) as { secret: string }).secret
    const editorVerify = await enrollVerifyEndpoint(
      jsonRequest(cms, {
        headers: { Authorization: `MFA ${enrollmentToken}` },
        body: { code: await previousStepTotp(editorSecret) },
      }),
    )
    expect(editorVerify.status).toBe(200)
    const editorSession = extractSessionCookie(editorVerify)

    // Anti-enumeration: unknown email, wrong code, and short password all return identical 400 RESET_FAILED.
    const unknownReset = await passwordResetEndpoint(
      jsonRequest(cms, { body: { email: 'nobody@example.test', code: '123456', password: 'new-long-password-1234' } }),
    )
    const badCodeReset = await passwordResetEndpoint(
      jsonRequest(cms, { body: { email: adminUser.email, code: '000000', password: 'new-long-password-1234' } }),
    )
    const shortPasswordReset = await passwordResetEndpoint(
      jsonRequest(cms, { body: { email: adminUser.email, code: adminRecoveryCodes[1], password: 'short' } }),
    )
    expect(unknownReset.status).toBe(400)
    expect(badCodeReset.status).toBe(400)
    expect(shortPasswordReset.status).toBe(400)
    expect(await unknownReset.json()).toEqual({ error: 'RESET_FAILED' })
    expect(await badCodeReset.json()).toEqual({ error: 'RESET_FAILED' })
    expect(await shortPasswordReset.json()).toEqual({ error: 'RESET_FAILED' })

    // Capture an active admin session before password reset.
    const freshAdmin = (await findUserByEmail(cms, adminUser.email))!
    const preResetSession = signMfaToken('session', freshAdmin.id, 3600, freshAdmin.sessionEpoch ?? 0)
    await expect(
      mfaSessionStrategy.authenticate({ headers: new Headers({ Authorization: `JWT ${preResetSession}` }), payload: cms }),
    ).resolves.toMatchObject({ user: { email: adminUser.email } })

    // Reset password using recovery code -> invalidates old session via sessionEpoch bump.
    const resetOk = await passwordResetEndpoint(
      jsonRequest(cms, {
        body: { email: adminUser.email, code: adminRecoveryCodes[1], password: 'rotated-admin-password-5678' },
      }),
    )
    expect(resetOk.status).toBe(200)
    await expect(
      mfaSessionStrategy.authenticate({ headers: new Headers({ Authorization: `JWT ${preResetSession}` }), payload: cms }),
    ).resolves.toEqual({ user: null })

    // Editor cannot call admin MFA reset endpoint.
    const editorDenied = await resetMfaEndpoint(
      jsonRequest(cms, { body: { email: adminUser.email }, user: { id: editorUser.id, role: 'editor' } }),
    )
    expect(editorDenied.status).toBe(403)

    // Admin resets editor MFA -> clears totpEnabled & mfaEnrolledAt and kills editor's existing session.
    const adminReset = await resetMfaEndpoint(
      jsonRequest(cms, { body: { email: editorUser.email }, user: { id: adminUser.id, role: 'admin' } }),
    )
    expect(adminReset.status).toBe(200)
    const resetEditor = (await findUserByEmail(cms, editorUser.email))!
    expect(resetEditor.totpEnabled).toBe(false)
    expect(resetEditor.mfaEnrolledAt).toBeNull()
    expect(resetEditor.totpSecret).toBeNull()
    expect(resetEditor.recoveryCodes).toBeNull()
    await expect(
      mfaSessionStrategy.authenticate({ headers: new Headers({ Authorization: `JWT ${editorSession}` }), payload: cms }),
    ).resolves.toEqual({ user: null })

    // Unenrolled editor cannot self-reset password (same RESET_FAILED error).
    const unenrolledReset = await passwordResetEndpoint(
      jsonRequest(cms, {
        body: { email: editorUser.email, code: totp(editorSecret, Date.now()), password: 'another-long-password-1234' },
      }),
    )
    expect(unenrolledReset.status).toBe(400)
    expect(await unenrolledReset.json()).toEqual({ error: 'RESET_FAILED' })
  })

  it('enforces account-level rate limiting across rotating trusted reverse-proxy IPs', async () => {
    process.env.TRUST_REVERSE_PROXY = 'true'
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const res = await loginEndpoint(
        jsonRequest(cms, {
          headers: { 'x-real-ip': `203.0.113.${attempt + 10}` },
          body: { email: adminUser.email, password: 'wrong-password' },
        }),
      )
      expect(res.status).toBe(401)
    }

    const fifth = await loginEndpoint(
      jsonRequest(cms, {
        headers: { 'x-real-ip': '203.0.113.99' },
        body: { email: adminUser.email, password: 'wrong-password' },
      }),
    )
    expect(fifth.status).toBe(429)
    expect(await fifth.json()).toMatchObject({ error: 'RATE_LIMITED' })

    // Even with the right password from yet another IP, the account remains locked.
    const blocked = await loginEndpoint(
      jsonRequest(cms, {
        headers: { 'x-real-ip': '198.51.100.42' },
        body: { email: adminUser.email, password: 'rotated-admin-password-5678' },
      }),
    )
    expect(blocked.status).toBe(429)
  })

  it('rejects replaying a used enrollmentToken on GET /api/users/mfa/enroll-begin and keeps existing MFA secrets untouched', async () => {
    const target = await createUserWithPassword(cms, {
      email: 'mfa-replay-begin@example.test',
      password: 'replay-begin-password-1234',
      role: 'editor',
    })
    const loginRes = await loginEndpoint(
      jsonRequest(cms, { body: { email: target.email, password: 'replay-begin-password-1234' } }),
    )
    expect(loginRes.status).toBe(200)
    const { enrollmentToken } = (await loginRes.json()) as { enrollmentToken: string }

    const beginRes = await enrollBeginEndpoint(
      jsonRequest(cms, { method: 'GET', path: '/api/users/mfa/enroll-begin', headers: { Authorization: `MFA ${enrollmentToken}` } }),
    )
    expect(beginRes.status).toBe(200)
    const { secret } = (await beginRes.json()) as { secret: string }

    const verifyRes = await enrollVerifyEndpoint(
      jsonRequest(cms, {
        path: '/api/users/mfa/enroll-verify',
        headers: { Authorization: `MFA ${enrollmentToken}` },
        body: { code: await previousStepTotp(secret) },
      }),
    )
    expect(verifyRes.status).toBe(200)

    const [before] = await rawRows(
      `SELECT totp_secret, totp_pending_secret, recovery_codes FROM users WHERE email = '${target.email}'`,
    )
    expect(before.totp_pending_secret).toBeNull()

    // Immediate replay is blocked by single-use jti consumption.
    const replayConsumed = await enrollBeginEndpoint(
      jsonRequest(cms, { method: 'GET', path: '/api/users/mfa/enroll-begin', headers: { Authorization: `MFA ${enrollmentToken}` } }),
    )
    expect(replayConsumed.status).toBe(401)
    expect(await replayConsumed.json()).toEqual({ error: 'UNAUTHENTICATED' })

    // Even after clearing in-memory consumed jtis (e.g. process restart or another pre-enrollment token),
    // the DB totpEnabled check still rejects enrollment tokens for already-enrolled accounts.
    resetConsumedMfaTokensForTests()
    const replayAfterClear = await enrollBeginEndpoint(
      jsonRequest(cms, { method: 'GET', path: '/api/users/mfa/enroll-begin', headers: { Authorization: `MFA ${enrollmentToken}` } }),
    )
    expect(replayAfterClear.status).toBe(401)
    expect(await replayAfterClear.json()).toEqual({ error: 'UNAUTHENTICATED' })

    const [after] = await rawRows(
      `SELECT totp_secret, totp_pending_secret, recovery_codes FROM users WHERE email = '${target.email}'`,
    )
    expect(after.totp_pending_secret).toBeNull()
    expect(after.totp_secret).toBe(before.totp_secret)
    expect(after.recovery_codes).toBe(before.recovery_codes)
  })

  it('rejects replaying a used enrollmentToken on POST /api/users/mfa/enroll-verify and keeps existing MFA secrets untouched', async () => {
    const target = await createUserWithPassword(cms, {
      email: 'mfa-replay-verify@example.test',
      password: 'replay-verify-password-1234',
      role: 'editor',
    })
    const loginRes = await loginEndpoint(
      jsonRequest(cms, { body: { email: target.email, password: 'replay-verify-password-1234' } }),
    )
    expect(loginRes.status).toBe(200)
    const { enrollmentToken } = (await loginRes.json()) as { enrollmentToken: string }

    const beginRes = await enrollBeginEndpoint(
      jsonRequest(cms, { method: 'GET', path: '/api/users/mfa/enroll-begin', headers: { Authorization: `MFA ${enrollmentToken}` } }),
    )
    expect(beginRes.status).toBe(200)
    const { secret } = (await beginRes.json()) as { secret: string }

    const verifyRes = await enrollVerifyEndpoint(
      jsonRequest(cms, {
        path: '/api/users/mfa/enroll-verify',
        headers: { Authorization: `MFA ${enrollmentToken}` },
        body: { code: await previousStepTotp(secret) },
      }),
    )
    expect(verifyRes.status).toBe(200)

    const [before] = await rawRows(
      `SELECT totp_secret, totp_pending_secret, recovery_codes FROM users WHERE email = '${target.email}'`,
    )
    expect(before.totp_pending_secret).toBeNull()

    // Immediate replay is blocked by single-use jti consumption.
    const replayConsumed = await enrollVerifyEndpoint(
      jsonRequest(cms, {
        path: '/api/users/mfa/enroll-verify',
        headers: { Authorization: `MFA ${enrollmentToken}` },
        body: { code: totp(secret, Date.now()) },
      }),
    )
    expect(replayConsumed.status).toBe(401)
    expect(await replayConsumed.json()).toEqual({ error: 'UNAUTHENTICATED' })

    // Even after clearing in-memory consumed jtis, DB totpEnabled check rejects the enrollment token.
    resetConsumedMfaTokensForTests()
    const replayAfterClear = await enrollVerifyEndpoint(
      jsonRequest(cms, {
        path: '/api/users/mfa/enroll-verify',
        headers: { Authorization: `MFA ${enrollmentToken}` },
        body: { code: totp(secret, Date.now()) },
      }),
    )
    expect(replayAfterClear.status).toBe(401)
    expect(await replayAfterClear.json()).toEqual({ error: 'UNAUTHENTICATED' })

    const [after] = await rawRows(
      `SELECT totp_secret, totp_pending_secret, recovery_codes FROM users WHERE email = '${target.email}'`,
    )
    expect(after.totp_pending_secret).toBeNull()
    expect(after.totp_secret).toBe(before.totp_secret)
    expect(after.recovery_codes).toBe(before.recovery_codes)
  })
})

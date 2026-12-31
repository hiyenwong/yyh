import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import { mfaSessionStrategy } from '../../src/lib/mfa/strategy'
import { signMfaToken } from '../../src/lib/mfa/token'

function createPayload(userOverrides: Record<string, unknown> = {}) {
  return {
    collections: {
      users: { config: { slug: 'users', auth: { depth: 0, useSessions: true, verify: false } } },
    },
    config: {
      admin: { user: 'users' },
      auth: { jwtOrder: ['JWT', 'Bearer', 'cookie'] },
      cookiePrefix: 'payload',
      csrf: ['http://203.0.113.10'],
      serverURL: 'http://203.0.113.10',
    },
    findByID: vi.fn(async () => ({
      id: 1,
      role: 'admin',
      email: 'admin@example.test',
      totpEnabled: true,
      mfaEnrolledAt: '2026-12-30T10:00:00.000Z',
      sessionEpoch: 0,
      hash: 'pbkdf2-sha256-v1:deadbeef',
      salt: '0123456789abcdef',
      totpSecret: 'v1.a.b.c',
      totpPendingSecret: null,
      totpLastStep: 55000000,
      recoveryCodes: '["salt:hash"]',
      ...userOverrides,
    })),
    secret: '0123456789abcdef0123456789abcdef',
  } as unknown as Payload
}

beforeEach(() => {
  vi.stubEnv('PAYLOAD_SECRET', '0123456789abcdef0123456789abcdef')
  vi.stubEnv('MFA_SECRET_KEY', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('mfaSessionStrategy same-origin cookie fallback & enforcement', () => {
  it('falls back to the MFA session cookie on same-host safe GET/HEAD requests without Fetch Metadata headers and strips secrets', async () => {
    const payload = createPayload()
    const token = signMfaToken('session', 1, 3600, 0)

    for (const method of ['GET', 'HEAD'] as const) {
      const headers = new Headers({ Cookie: `payload-token=${token}`, Host: '203.0.113.10' })
      const result = await mfaSessionStrategy.authenticate({ headers, payload, req: { method } as never })
      expect(result.user).toMatchObject({
        id: 1,
        email: 'admin@example.test',
        role: 'admin',
        totpEnabled: true,
        mfaEnrolledAt: '2026-12-30T10:00:00.000Z',
        collection: 'users',
        _strategy: 'yyh-mfa-session',
      })
      const returned = result.user as unknown as Record<string, unknown>
      expect(returned.hash).toBeUndefined()
      expect(returned.salt).toBeUndefined()
      expect(returned.totpSecret).toBeUndefined()
      expect(returned.totpPendingSecret).toBeUndefined()
      expect(returned.totpLastStep).toBeUndefined()
      expect(returned.recoveryCodes).toBeUndefined()
      expect(returned.sessionEpoch).toBeUndefined()
    }
    expect(payload.findByID).toHaveBeenCalledWith(expect.objectContaining({ showHiddenFields: true, overrideAccess: true }))
  })

  it('rejects unsafe methods, foreign hosts, and explicit cross-site headers on cookie fallback', async () => {
    const payload = createPayload()
    const token = signMfaToken('session', 1, 3600, 0)

    await expect(
      mfaSessionStrategy.authenticate({
        headers: new Headers({ Cookie: `payload-token=${token}`, Host: '203.0.113.10' }),
        payload,
        req: { method: 'POST' } as never,
      }),
    ).resolves.toEqual({ user: null })

    await expect(
      mfaSessionStrategy.authenticate({
        headers: new Headers({ Cookie: `payload-token=${token}`, Host: 'evil.test' }),
        payload,
        req: { method: 'GET' } as never,
      }),
    ).resolves.toEqual({ user: null })

    await expect(
      mfaSessionStrategy.authenticate({
        headers: new Headers({ Cookie: `payload-token=${token}`, Host: '203.0.113.10', 'Sec-Fetch-Site': 'cross-site' }),
        payload,
        req: { method: 'GET' } as never,
      }),
    ).resolves.toEqual({ user: null })

    await expect(
      mfaSessionStrategy.authenticate({
        headers: new Headers({ Cookie: `payload-token=${token}`, Host: '203.0.113.10', Origin: 'http://evil.test' }),
        payload,
        req: { method: 'GET' } as never,
      }),
    ).resolves.toEqual({ user: null })
  })

  it('rejects non-session tokens, legacy stock JWTs, unenrolled users, and stale session epochs', async () => {
    const payload = createPayload()
    const challenge = signMfaToken('mfa-challenge', 1, 300)
    const enroll = signMfaToken('mfa-enroll', 1, 600)
    const { jwtSign } = await import('payload')
    const { token: legacyJwt } = await jwtSign({
      fieldsToSign: { id: 1, collection: 'users' },
      secret: payload.secret,
      tokenExpiration: 3600,
    })

    for (const badToken of [challenge, enroll, legacyJwt]) {
      await expect(
        mfaSessionStrategy.authenticate({
          headers: new Headers({ Cookie: `payload-token=${badToken}`, Host: '203.0.113.10' }),
          payload,
          req: { method: 'GET' } as never,
        }),
      ).resolves.toEqual({ user: null })
    }

    const session = signMfaToken('session', 1, 3600, 0)
    const unenrolled = createPayload({ totpEnabled: false })
    await expect(
      mfaSessionStrategy.authenticate({
        headers: new Headers({ Cookie: `payload-token=${session}`, Host: '203.0.113.10' }),
        payload: unenrolled,
        req: { method: 'GET' } as never,
      }),
    ).resolves.toEqual({ user: null })

    const bumpedEpoch = createPayload({ sessionEpoch: 1 })
    await expect(
      mfaSessionStrategy.authenticate({
        headers: new Headers({ Cookie: `payload-token=${session}`, Host: '203.0.113.10' }),
        payload: bumpedEpoch,
        req: { method: 'GET' } as never,
      }),
    ).resolves.toEqual({ user: null })
  })
})

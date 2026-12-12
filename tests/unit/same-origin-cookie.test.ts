import { expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import { sameOriginCookieStrategy } from '../../src/lib/payload/same-origin-cookie'

function createPayload() {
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
      sessions: [{ id: 'session-1' }],
    })),
    secret: '0123456789abcdef0123456789abcdef',
  } as unknown as Payload
}

it('falls back to the cookie on same-host safe requests without Fetch Metadata headers', async () => {
  const payload = createPayload()
  const { jwtSign } = await import('payload')
  const { token } = await jwtSign({
    fieldsToSign: { id: 1, collection: 'users', sid: 'session-1' },
    secret: payload.secret,
    tokenExpiration: 3600,
  })
  const headers = new Headers({ Cookie: `payload-token=${token}`, Host: '203.0.113.10' })
  const result = await sameOriginCookieStrategy.authenticate({ headers, payload, req: { method: 'GET' } as never })
  expect(result.user).toMatchObject({ id: 1, collection: 'users', _strategy: 'same-origin-cookie' })
})

it('rejects unsafe methods, foreign hosts and explicit cross-site metadata', async () => {
  const payload = createPayload()
  const headers = new Headers({ Cookie: 'payload-token=invalid', Host: '203.0.113.10' })
  await expect(sameOriginCookieStrategy.authenticate({ headers, payload, req: { method: 'POST' } as never })).resolves.toEqual({ user: null })
  await expect(sameOriginCookieStrategy.authenticate({ headers: new Headers({ Cookie: 'payload-token=invalid', Host: 'evil.test' }), payload, req: { method: 'GET' } as never })).resolves.toEqual({ user: null })
  await expect(sameOriginCookieStrategy.authenticate({ headers: new Headers({ Cookie: 'payload-token=invalid', Host: '203.0.113.10', 'Sec-Fetch-Site': 'cross-site' }), payload, req: { method: 'GET' } as never })).resolves.toEqual({ user: null })
})

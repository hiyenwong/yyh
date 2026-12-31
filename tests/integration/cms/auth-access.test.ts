import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Payload, PayloadRequest } from 'payload'
import { loginEndpoint } from '../../../src/lib/mfa/endpoints'
import { resetRateLimitsForTests } from '../../../src/lib/mfa/rate-limit'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createAndLoginMfaUser, createEnrolledMfaUser } from '../../setup/mfa-test-auth'

function loginRequest(cms: Payload, body: { email: string; password: string }): PayloadRequest {
  const req = new Request('http://localhost:3000/api/users/mfa/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return Object.assign(req, { payload: cms, user: null }) as unknown as PayloadRequest
}

describe('CMS user management', () => {
  let cms: Payload
  const email = 'admin@example.test'
  const password = randomUUID()
  let adminUser: Record<string, unknown>

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
    const enrolled = await createAndLoginMfaUser(cms, { email, password, role: 'admin' })
    adminUser = { ...enrolled.user, collection: 'users' }
  })

  beforeEach(() => {
    resetRateLimitsForTests()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('allows admins to provision editors with controlled newPassword hashing and denies editor and anonymous user listing', async () => {
    const editorPassword = `editor-${randomUUID()}`
    const editor = await cms.create({
      collection: 'users',
      overrideAccess: false,
      user: adminUser as never,
      data: { email: 'editor@example.test', newPassword: editorPassword, role: 'editor' },
    })

    // The newly provisioned editor can authenticate step 1 and is forced into TOTP enrollment.
    const editorLogin = await loginEndpoint(loginRequest(cms, { email: 'editor@example.test', password: editorPassword }))
    expect(editorLogin.status).toBe(200)
    expect(await editorLogin.json()).toMatchObject({ mfaRequired: false })

    await expect(cms.find({ collection: 'users', overrideAccess: false })).rejects.toThrow()
    await expect(cms.find({ collection: 'users', overrideAccess: false, user: { ...editor, collection: 'users' } as never })).rejects.toThrow()
    await expect(cms.update({
      collection: 'users', id: editor.id, user: { ...editor, collection: 'users' } as never, overrideAccess: false, data: { role: 'admin' },
    })).rejects.toThrow()
  })

  it('uses the same error for unknown accounts and incorrect passwords', async () => {
    const unknownRes = await loginEndpoint(loginRequest(cms, { email: 'missing@example.test', password }))
    const wrongRes = await loginEndpoint(loginRequest(cms, { email, password: randomUUID() }))
    expect(unknownRes.status).toBe(401)
    expect(wrongRes.status).toBe(401)
    expect(await wrongRes.json()).toEqual(await unknownRes.json())
  })

  it('locks an account after five failures for 15 minutes', async () => {
    const lockedEmail = 'lock@example.test'
    const lockedPassword = `locked-${randomUUID()}`
    await createEnrolledMfaUser(cms, { email: lockedEmail, password: lockedPassword, role: 'editor' })

    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await loginEndpoint(loginRequest(cms, { email: lockedEmail, password: randomUUID() }))
      expect(res.status).toBe(401)
    }
    const fifth = await loginEndpoint(loginRequest(cms, { email: lockedEmail, password: randomUUID() }))
    expect(fifth.status).toBe(429)
    const fifthBody = (await fifth.json()) as { error: string; retryAfterSeconds: number }
    expect(fifthBody.error).toBe('RATE_LIMITED')
    expect(fifthBody.retryAfterSeconds).toBeGreaterThan(14 * 60)

    const blocked = await loginEndpoint(loginRequest(cms, { email: lockedEmail, password: lockedPassword }))
    expect(blocked.status).toBe(429)
  })
})

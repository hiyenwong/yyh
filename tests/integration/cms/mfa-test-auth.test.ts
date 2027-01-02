import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import { createEnrolledMfaUser } from '../../setup/mfa-test-auth'

const STEP_MS = 30_000

describe('MFA test fixture vs. the TOTP step boundary', () => {
  let cms: Payload

  beforeAll(async () => {
    const { getPayloadClient } = await import('../../../src/lib/payload/server')
    cms = await getPayloadClient()
    await cms.db.migrate()
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  // CI failed with "Invalid code" whenever a 30s boundary passed between the fixture
  // generating its enrollment code and the product checking it. Force that timing:
  // start the enrollment 3s before a boundary and make the checking lookup take 4s.
  it('enrolls when a step boundary passes while the code is being verified', async () => {
    const realNow = Date.now
    let offset = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset)
    const findByID = cms.findByID.bind(cms)
    let jumpsToBoundary = 0
    let delayedVerifications = 0
    const lookup = vi.spyOn(cms, 'findByID').mockImplementation((async (args: Parameters<Payload['findByID']>[0]) => {
      const doc = (await findByID(args)) as unknown as { totpPendingSecret?: string | null }
      if (!doc.totpPendingSecret) {
        // beginTotpEnrollment's lookup: move the clock to 3s before the next boundary.
        const now = realNow() + offset
        offset += STEP_MS - (now % STEP_MS) - 3_000
        jumpsToBoundary += 1
      } else {
        // verifyTotpEnrollment's lookup: the code already exists, now 4s go by.
        offset += 4_000
        delayedVerifications += 1
      }
      return doc
    }) as unknown as Payload['findByID'])

    try {
      const account = await createEnrolledMfaUser(cms, { email: 'boundary@example.test', password: 'boundary-password-1234', role: 'editor' })
      expect(jumpsToBoundary).toBe(1)
      expect(delayedVerifications).toBe(1)
      expect(account.user.totpEnabled).toBe(true)
      // The current step stays unconsumed, so a real login can follow immediately.
      expect(account.user.totpLastStep).toBeLessThan(Math.floor(Date.now() / STEP_MS))
    } finally {
      lookup.mockRestore()
      clock.mockRestore()
    }
  })
})

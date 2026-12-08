import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Payload } from 'payload'
import { getPayloadClient } from '../../../src/lib/payload/server'

describe('CMS user management', () => {
  let cms: Payload
  const email = 'admin@example.test'
  const password = randomUUID()
  const login = (email: string, password: string) =>
    cms.login({ collection: 'users', data: { email, password } })

  beforeAll(async () => {
    cms = await getPayloadClient()
    await cms.db.migrate()
    await cms.create({ collection: 'users', data: { email, password, role: 'admin' } })
  })

  afterAll(async () => {
    await cms?.destroy()
  })

  it('allows admins to provision editors and denies editor and anonymous user listing', async () => {
    const { user: admin } = await login(email, password)
    const editor = await cms.create({
      collection: 'users',
      overrideAccess: false,
      user: admin,
      data: { email: 'editor@example.test', password, role: 'editor' },
    })
    await expect(cms.find({ collection: 'users', overrideAccess: false })).rejects.toThrow()
    await expect(cms.find({ collection: 'users', overrideAccess: false, user: editor })).rejects.toThrow()
    await expect(cms.update({
      collection: 'users', id: editor.id, user: editor, overrideAccess: false, data: { role: 'admin' },
    })).rejects.toThrow()
  })

  it('uses the same error for unknown accounts and incorrect passwords', async () => {
    const unknown = await login('missing@example.test', password).catch((error: unknown) => error)
    expect(unknown).toBeInstanceOf(Error)
    await expect(login(email, randomUUID())).rejects.toThrow(unknown instanceof Error ? unknown.message : '')
  })

  it('locks an account after five failures for 15 minutes', async () => {
    const lockedEmail = 'lock@example.test'
    const account = await cms.create({
      collection: 'users', data: { email: lockedEmail, password, role: 'editor' },
    })
    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(login(lockedEmail, randomUUID())).rejects.toThrow()
    }
    await expect(login(lockedEmail, password)).rejects.toThrow()
    const stored = await cms.findByID({ collection: 'users', id: account.id, showHiddenFields: true })
    expect(Date.parse(stored.lockUntil ?? '') - Date.now()).toBeGreaterThan(14 * 60_000)
  })
})

import { getPayloadClient } from '../../../src/lib/payload/server'
import { manageableKeys } from '../../../src/access/collection-keys'

export default async function setup() {
  const cms = await getPayloadClient()
  try {
    await cms.db.migrate()
    for (const role of ['admin', 'editor'] as const) {
      const password = process.env[role === 'admin' ? 'E2E_ADMIN_PASSWORD' : 'E2E_EDITOR_PASSWORD']
      if (!password) throw new Error('Missing generated test account password')
      const email = `${role}@example.test`
      // The setup runs against a fresh database on every CI run, but a developer reusing one
      // server and database across runs needs a second run not to fail on the existing account.
      const data = { email, password, role, ...(role === 'editor' && { assignedCollections: [...manageableKeys] }) }
      const existing = await cms.find({ collection: 'users', where: { email: { equals: email } }, limit: 1 })
      if (existing.docs.length > 0) {
        await cms.update({ collection: 'users', id: existing.docs[0].id, data })
      } else {
        await cms.create({ collection: 'users', data })
      }
    }
    // The autosave sandbox collection is visible only to this account, so dashboard and
    // navigation assertions for the admin/editor accounts stay untouched.
    await cms.create({
      collection: 'users',
      data: { email: 'sandbox-editor@example.test', password: process.env.E2E_EDITOR_PASSWORD, role: 'editor' },
    }).catch(async () => {
      const existing = await cms.find({ collection: 'users', where: { email: { equals: 'sandbox-editor@example.test' } }, limit: 1 })
      if (existing.docs[0]) await cms.update({ collection: 'users', id: existing.docs[0].id, data: { password: process.env.E2E_EDITOR_PASSWORD } })
    })
  } finally {
    await cms.destroy()
  }
}

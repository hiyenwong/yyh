import { getPayloadClient } from '../../../src/lib/payload/server'
import { manageableKeys } from '../../../src/access/collection-keys'

export default async function setup() {
  const cms = await getPayloadClient()
  try {
    await cms.db.migrate()
    for (const role of ['admin', 'editor'] as const) {
      const password = process.env[role === 'admin' ? 'E2E_ADMIN_PASSWORD' : 'E2E_EDITOR_PASSWORD']
      if (!password) throw new Error('Missing generated test account password')
      await cms.create({
        collection: 'users',
        data: { email: `${role}@example.test`, password, role, ...(role === 'editor' && { assignedCollections: [...manageableKeys] }) },
      })
    }
  } finally {
    await cms.destroy()
  }
}

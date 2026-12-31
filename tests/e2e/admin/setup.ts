import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { manageableKeys } from '../../../src/access/collection-keys'
import { timeStepFor } from '../../../src/lib/mfa/totp'
import { createUserWithPassword } from '../../../src/lib/mfa/users'
import { getPayloadClient } from '../../../src/lib/payload/server'
import { createEnrolledMfaUser } from '../../setup/mfa-test-auth'

export default async function setup() {
  const cms = await getPayloadClient()
  try {
    await cms.db.migrate()
    const adminPassword = process.env.E2E_ADMIN_PASSWORD
    const editorPassword = process.env.E2E_EDITOR_PASSWORD
    if (!adminPassword || !editorPassword) throw new Error('Missing generated test account password')

    const initialStep = timeStepFor(Date.now() - 30_000)
    const allManaged = [...manageableKeys]
    const admin = await createEnrolledMfaUser(cms, { email: 'admin@example.test', password: adminPassword, role: 'admin' })
    const editor = await createEnrolledMfaUser(cms, { email: 'editor@example.test', password: editorPassword, role: 'editor', assignedCollections: allManaged })
    // The autosave sandbox collection is visible only to this account, so dashboard and
    // navigation assertions for the admin/editor accounts stay untouched.
    const sandboxEditor = await createEnrolledMfaUser(cms, { email: 'sandbox-editor@example.test', password: editorPassword, role: 'editor' })
    const resetTarget = await createEnrolledMfaUser(cms, { email: 'reset-target@example.test', password: editorPassword, role: 'editor', assignedCollections: allManaged })
    const forgotTarget = await createEnrolledMfaUser(cms, { email: 'forgot-target@example.test', password: editorPassword, role: 'editor', assignedCollections: allManaged })
    await createUserWithPassword(cms, { email: 'unenrolled@example.test', password: editorPassword, role: 'editor', assignedCollections: allManaged })

    const runDir = process.env.YYH_ADMIN_TEST_RUN
    if (!runDir) throw new Error('Missing YYH_ADMIN_TEST_RUN directory')
    writeFileSync(
      join(runDir, 'mfa-state.json'),
      JSON.stringify({
        accounts: {
          admin: { id: admin.user.id, email: admin.email, password: adminPassword, secret: admin.secret, recoveryCodes: admin.recoveryCodes, lastStep: initialStep },
          editor: { id: editor.user.id, email: editor.email, password: editorPassword, secret: editor.secret, recoveryCodes: editor.recoveryCodes, lastStep: initialStep },
          sandboxEditor: { id: sandboxEditor.user.id, email: sandboxEditor.email, password: editorPassword, secret: sandboxEditor.secret, recoveryCodes: sandboxEditor.recoveryCodes, lastStep: initialStep },
          resetTarget: { id: resetTarget.user.id, email: resetTarget.email, password: editorPassword, secret: resetTarget.secret, recoveryCodes: resetTarget.recoveryCodes, lastStep: initialStep },
          forgotTarget: { id: forgotTarget.user.id, email: forgotTarget.email, password: editorPassword, secret: forgotTarget.secret, recoveryCodes: forgotTarget.recoveryCodes, lastStep: initialStep },
          unenrolled: { email: 'unenrolled@example.test', password: editorPassword },
        },
        sessions: {},
      }),
    )
  } finally {
    await cms.destroy()
  }
}

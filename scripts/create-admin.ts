import { getPayloadClient } from '../src/lib/payload/server'
import { adminRoutes } from '../src/lib/http/admin-routes'
import { createUserWithPassword } from '../src/lib/mfa/users'

const email = process.env.ADMIN_EMAIL?.trim()
const password = process.env.ADMIN_PASSWORD
if (!email || !password || password.length < 16 || /password|example|changeme/i.test(password)) {
  throw new Error('Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of at least 16 characters')
}

const cms = await getPayloadClient()
try {
  const existing = await cms.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, overrideAccess: true })
  if (existing.docs[0]?.role === 'admin') {
    process.stdout.write('Administrator already exists.\n')
  } else if (existing.docs.length) {
    throw new Error('This email is already registered to an editor')
  } else {
    await createUserWithPassword(cms, { email, password, role: 'admin' })
    process.stdout.write(`Administrator created. Sign in at ${adminRoutes().login} to enroll TOTP.\n`)
  }
} finally {
  await cms.destroy()
}

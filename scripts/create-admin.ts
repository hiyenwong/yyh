import { getPayloadClient } from '../src/lib/payload/server'

const email = process.env.ADMIN_EMAIL?.trim()
const password = process.env.ADMIN_PASSWORD
if (!email || !password || password.length < 16 || /password|example|changeme/i.test(password)) {
  throw new Error('Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of at least 16 characters')
}

const cms = await getPayloadClient()
try {
  const existing = await cms.find({ collection: 'users', where: { email: { equals: email } }, limit: 1 })
  if (existing.docs[0]?.role === 'admin') {
    process.stdout.write('Administrator already exists.\n')
  } else if (existing.docs.length) {
    throw new Error('This email is already registered to an editor')
  } else {
    await cms.create({ collection: 'users', data: { email, password, role: 'admin' } })
    process.stdout.write('Administrator created.\n')
  }
} finally {
  await cms.destroy()
}

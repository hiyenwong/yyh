// Ops emergency CLI (HIY-9): clears a user's TOTP credentials so they re-enroll on next
// login, and invalidates their existing sessions. Run on the server, locally against the
// production database copy or in production maintenance:
//
//   pnpm payload run scripts/reset-mfa.ts <email>
//
// Use only with the user's verification out-of-band (a voice call or a second admin's
// confirmation); the script intentionally performs no interactive confirmation so it can
// run in deployment shells.

import { getPayloadClient } from '../src/lib/payload/server'
import { findUserByEmail, resetUserMfa } from '../src/lib/mfa/users'

const email = process.argv[2]?.trim().toLowerCase()
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error('Usage: pnpm payload run scripts/reset-mfa.ts <email>')
}

const cms = await getPayloadClient()
try {
  const user = await findUserByEmail(cms, email)
  if (!user) throw new Error(`No user found for ${email}`)
  await resetUserMfa(cms, user.id)
  process.stdout.write(`MFA reset for ${email}. Their sessions were invalidated; they must sign in again and re-enroll TOTP.\n`)
} finally {
  await cms.destroy()
}

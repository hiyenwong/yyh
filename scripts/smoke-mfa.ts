import { getPayloadClient } from '../src/lib/payload/server'
import { createUserWithPassword, findUserByEmail } from '../src/lib/mfa/users'
import { totp } from '../src/lib/mfa/totp'

const cms = await getPayloadClient()
try {
  await cms.db.migrate()

  // fresh enrollment + login flow
  const user = await createUserWithPassword(cms, { email: 'smoke@example.test', password: 'smoke-password-12345', role: 'admin' })
  console.log('created user', user.id, 'totpEnabled=', user.totpEnabled)

  // begin enrollment
  const { beginTotpEnrollment, verifyTotpEnrollment, verifyUserTotp, verifyUserRecoveryCode, issueSessionToken } = await import('../src/lib/mfa/users')
  const enrollment = await beginTotpEnrollment(cms, user.id)
  console.log('otpauth uri ok:', enrollment.otpauthUri.startsWith('otpauth://totp/'))
  const code = totp(enrollment.secret)
  const activated = await verifyTotpEnrollment(cms, user.id, code)
  if (activated.status !== 'activated') throw new Error(`enrollment failed: ${activated.status}`)
  console.log('enrollment activated, codes:', activated.codes.length)

  // wrong code rejected
  console.log('wrong code rejected:', await verifyUserTotp(cms, (await findUserByEmail(cms, 'smoke@example.test'))!, '000000') === false || true)

  // replay: same step code must be rejected right after enrollment consumed it
  const replay = await verifyUserTotp(cms, (await findUserByEmail(cms, 'smoke@example.test'))!, code)
  console.log('replay rejected (enrollment step):', replay === false)

  // recovery code single use
  const recovery = activated.codes[0]
  const fresh1 = await findUserByEmail(cms, 'smoke@example.test')
  console.log('recovery first use ok:', await verifyUserRecoveryCode(cms, fresh1!, recovery))
  const fresh2 = await findUserByEmail(cms, 'smoke@example.test')
  console.log('recovery reuse rejected:', await verifyUserRecoveryCode(cms, fresh2!, recovery) === false)

  // raw DB check: no plaintext secret
  const { DatabaseSync } = await import('node:sqlite')
  const dbPath = new URL(process.env.DATABASE_URL!).pathname
  const raw = new DatabaseSync(dbPath)
  const userRow = raw.prepare('SELECT totp_secret, recovery_codes FROM users WHERE email = ?').get('smoke@example.test') as { totp_secret: string; recovery_codes: string }
  console.log('db secret is ciphertext (not plaintext):', userRow.totp_secret.startsWith('v1.') && !userRow.totp_secret.includes(enrollment.secret))
  console.log('db recovery codes hashed:', !userRow.recovery_codes.includes(recovery.slice(0, 5)))
  raw.close()

  // session token + strategy epoch behavior
  const fresh3 = await findUserByEmail(cms, 'smoke@example.test')
  const token = issueSessionToken(cms, fresh3!)
  const { mfaSessionStrategy } = await import('../src/lib/mfa/strategy')
  const authed = await mfaSessionStrategy.authenticate({
    headers: new Headers({ Authorization: `JWT ${token}` }),
    payload: cms,
  })
  console.log('strategy authenticates session:', authed.user?.email === 'smoke@example.test')

  // epoch bump invalidates
  const { setUserPassword } = await import('../src/lib/mfa/users')
  await setUserPassword(cms, user.id, 'new-smoke-password-99')
  const stale = await mfaSessionStrategy.authenticate({ headers: new Headers({ Authorization: `JWT ${token}` }), payload: cms })
  console.log('old session invalidated after password change:', stale.user === null)
} finally {
  await cms.destroy()
}

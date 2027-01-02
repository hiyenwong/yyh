import type { Payload } from 'payload'
import type { ManageableKey } from '../../access/collection-keys'
import { buildOtpauthUri, generateTotpSecret, isStepAllowed, verifyTotpWindow } from './totp'
import { decryptSecret, encryptSecret } from './crypto'
import { generateRecoveryCodes, consumeRecoveryCode, hashRecoveryCode } from './recovery'
import { hashPassword } from './password'
import { signMfaToken } from './token'

// Field-level view of the MFA columns on the users collection.
export interface MfaUser {
  id: number | string
  email: string
  role: 'admin' | 'editor'
  hash?: string | null
  salt?: string | null
  totpEnabled?: boolean | null
  mfaEnrolledAt?: string | null
  totpSecret?: string | null
  totpPendingSecret?: string | null
  totpLastStep?: number | null
  recoveryCodes?: string | null
  sessionEpoch?: number | null
}

export function sessionEpochOf(user: Pick<MfaUser, 'sessionEpoch'>): number {
  return typeof user.sessionEpoch === 'number' ? user.sessionEpoch : 0
}

export async function findUserByEmail(payload: Payload, email: string): Promise<MfaUser | null> {
  const result = await payload.find({
    collection: 'users',
    where: { email: { equals: email.trim().toLowerCase() } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    showHiddenFields: true,
  })
  return (result.docs[0] as MfaUser | undefined) ?? null
}

export async function findUserById(payload: Payload, id: number | string): Promise<MfaUser | null> {
  try {
    return (await payload.findByID({ collection: 'users', id, depth: 0, overrideAccess: true, showHiddenFields: true })) as MfaUser
  } catch {
    return null
  }
}

// Same lookup for callers that must tell "no such account" (null) from a failed read (throws).
export async function readUserById(payload: Payload, id: number | string): Promise<MfaUser | null> {
  return (await payload.findByID({ collection: 'users', id, depth: 0, overrideAccess: true, showHiddenFields: true, disableErrors: true })) as MfaUser | null
}

// Passwords are hashed by us (not by the disabled local strategy) in Payload's storage format.
export async function createUserWithPassword(
  payload: Payload,
  input: { email: string; password: string; role: 'admin' | 'editor'; assignedCollections?: ManageableKey[] },
): Promise<MfaUser> {
  const { hash, salt } = hashPassword(input.password, payload.config.auth.passwordHashIterations)
  const doc = (await payload.create({
    collection: 'users',
    data: {
      email: input.email.trim().toLowerCase(),
      role: input.role,
      ...(input.assignedCollections !== undefined && { assignedCollections: input.assignedCollections }),
    },
    overrideAccess: true,
  })) as MfaUser
  await payload.db.updateOne({
    collection: 'users',
    where: { id: { equals: doc.id } },
    data: { hash, salt },
  })
  return { ...doc, hash, salt }
}

// Sets a new password and invalidates every session issued before this moment.
export async function setUserPassword(payload: Payload, userId: number | string, password: string): Promise<void> {
  const { hash, salt } = hashPassword(password, payload.config.auth.passwordHashIterations)
  const user = await findUserById(payload, userId)
  await payload.db.updateOne({
    collection: 'users',
    where: { id: { equals: userId } },
    data: { hash, salt, sessionEpoch: sessionEpochOf(user ?? { sessionEpoch: null }) + 1 },
  })
}

function otpIssuer(): string {
  try {
    return new URL(process.env.SITE_URL ?? 'http://localhost:3000').hostname || 'yyh'
  } catch {
    return 'yyh'
  }
}

export interface TotpEnrollmentStart {
  secret: string
  otpauthUri: string
}

// Starts (or reuses) a pending enrollment. The plaintext secret is returned exactly once
// here, for the locally rendered QR code and the manual-copy field; only the ciphertext
// is persisted.
export async function beginTotpEnrollment(payload: Payload, userId: number | string): Promise<TotpEnrollmentStart> {
  const user = await findUserById(payload, userId)
  if (!user) throw new Error('User not found')
  let secret: string
  if (user.totpPendingSecret) {
    secret = decryptSecret(user.totpPendingSecret)
  } else {
    secret = generateTotpSecret()
    await payload.db.updateOne({
      collection: 'users',
      where: { id: { equals: userId } },
      data: { totpPendingSecret: encryptSecret(secret) },
    })
  }
  return { secret, otpauthUri: buildOtpauthUri({ accountName: user.email, issuer: otpIssuer(), secret }) }
}

export type TotpEnrollmentResult =
  | { status: 'activated'; codes: string[]; step: number }
  | { status: 'no-pending' }
  | { status: 'invalid-code' }

// Confirms a pending enrollment with a valid code. On success TOTP is activated, the matched
// time step becomes the monotonic replay floor, and fresh recovery codes are returned once.
// Only the two caller mistakes are results; storage and decryption faults throw.
export async function verifyTotpEnrollment(payload: Payload, userId: number | string, code: string): Promise<TotpEnrollmentResult> {
  const user = await readUserById(payload, userId)
  if (!user?.totpPendingSecret) return { status: 'no-pending' }
  const secret = decryptSecret(user.totpPendingSecret)
  const result = verifyTotpWindow(secret, code)
  if (!result.ok || result.step == null) return { status: 'invalid-code' }
  const codes = generateRecoveryCodes()
  const enrolledAt = new Date().toISOString()
  await payload.db.updateOne({
    collection: 'users',
    where: { id: { equals: userId } },
    data: {
      totpEnabled: true,
      mfaEnrolledAt: enrolledAt,
      totpSecret: encryptSecret(secret),
      totpPendingSecret: null,
      totpLastStep: result.step,
      recoveryCodes: JSON.stringify(codes.map(hashRecoveryCode)),
    },
  })
  return { status: 'activated', codes, step: result.step }
}

export function totpSecretForVerification(user: MfaUser): string | null {
  if (!user.totpSecret) return null
  try {
    return decryptSecret(user.totpSecret)
  } catch {
    return null
  }
}

// Verifies a login/reset TOTP code with ±1 step drift and monotonic anti-replay.
export async function verifyUserTotp(payload: Payload, user: MfaUser, code: string): Promise<boolean> {
  const secret = totpSecretForVerification(user)
  if (!secret) return false
  const result = verifyTotpWindow(secret, code)
  if (!result.ok || result.step == null) return false
  if (!isStepAllowed(result.step, user.totpLastStep)) return false
  await payload.db.updateOne({
    collection: 'users',
    where: { id: { equals: user.id } },
    data: { totpLastStep: result.step },
  })
  return true
}

export function recoveryCodeHashes(user: MfaUser): string[] {
  if (!user.recoveryCodes) return []
  try {
    const parsed: unknown = JSON.parse(user.recoveryCodes)
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

// Consumes a recovery code exactly once; returns false when no hash matches.
export async function verifyUserRecoveryCode(payload: Payload, user: MfaUser, code: string): Promise<boolean> {
  const remaining = consumeRecoveryCode(recoveryCodeHashes(user), code)
  if (remaining === null) return false
  await payload.db.updateOne({
    collection: 'users',
    where: { id: { equals: user.id } },
    data: { recoveryCodes: JSON.stringify(remaining) },
  })
  return true
}

// Clears every MFA credential so the user re-enrolls on next login, and kills existing
// sessions by bumping the epoch. Admin-only operation.
export async function resetUserMfa(payload: Payload, userId: number | string): Promise<void> {
  const user = await findUserById(payload, userId)
  if (!user) throw new Error('User not found')
  await payload.db.updateOne({
    collection: 'users',
    where: { id: { equals: userId } },
    data: {
      totpEnabled: false,
      mfaEnrolledAt: null,
      totpSecret: null,
      totpPendingSecret: null,
      totpLastStep: null,
      recoveryCodes: null,
      sessionEpoch: sessionEpochOf(user) + 1,
    },
  })
}

export function issueSessionToken(payload: Payload, user: MfaUser): string {
  const auth = payload.collections.users.config.auth
  return signMfaToken('session', user.id, auth.tokenExpiration, sessionEpochOf(user))
}

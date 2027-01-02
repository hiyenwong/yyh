import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from '@playwright/test'
import { timeStepFor, totp } from '../../../src/lib/mfa/totp'
import { previousStepTotp } from '../../setup/totp-step'

export type E2eRole = 'admin' | 'editor' | 'sandboxEditor'
export type EnrolledAccountKey = 'admin' | 'editor' | 'sandboxEditor' | 'resetTarget' | 'forgotTarget'

interface EnrolledState {
  id: number | string
  email: string
  password: string
  secret: string
  recoveryCodes: string[]
  lastStep: number
}

interface MfaRunState {
  accounts: {
    admin: EnrolledState
    editor: EnrolledState
    sandboxEditor: EnrolledState
    resetTarget: EnrolledState
    forgotTarget: EnrolledState
    unenrolled: { email: string; password: string }
  }
  sessions: Partial<Record<E2eRole, string>>
}

function stateFilePath(): string {
  const dir = process.env.YYH_ADMIN_TEST_RUN
  if (!dir) throw new Error('Missing YYH_ADMIN_TEST_RUN directory')
  return join(dir, 'mfa-state.json')
}

export function readMfaState(): MfaRunState {
  return JSON.parse(readFileSync(stateFilePath(), 'utf8')) as MfaRunState
}

function writeMfaState(state: MfaRunState): void {
  writeFileSync(stateFilePath(), JSON.stringify(state))
}

export function roleUserId(role: EnrolledAccountKey): number {
  return Number(readMfaState().accounts[role].id)
}

export async function nextMfaFactor(key: EnrolledAccountKey): Promise<{ mode: 'totp' | 'recovery'; code: string; email: string; password: string }> {
  const state = readMfaState()
  const account = state.accounts[key]
  const now = Date.now()
  const currentStep = timeStepFor(now)

  if (currentStep > account.lastStep) {
    account.lastStep = currentStep
    writeMfaState(state)
    return { mode: 'totp', code: totp(account.secret, now), email: account.email, password: account.password }
  }
  if (currentStep + 1 > account.lastStep) {
    account.lastStep = currentStep + 1
    writeMfaState(state)
    return { mode: 'totp', code: totp(account.secret, now + 30_000), email: account.email, password: account.password }
  }
  const recovery = account.recoveryCodes.shift()
  if (recovery) {
    writeMfaState(state)
    return { mode: 'recovery', code: recovery, email: account.email, password: account.password }
  }
  // If every recovery code and the +1 drift step were already consumed in the same 30s window,
  // wait cleanly for the next real TOTP step (zero backdoors).
  const targetStep = account.lastStep + 1
  const waitMs = Math.max(0, (targetStep - 1) * 30_000 - Date.now() + 250)
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
  const refreshed = readMfaState()
  const next = refreshed.accounts[key]
  next.lastStep = targetStep
  writeMfaState(refreshed)
  return { mode: 'totp', code: totp(next.secret, targetStep * 30_000), email: next.email, password: next.password }
}

function parseSessionToken(setCookieHeader: string): string {
  const match = setCookieHeader.match(/payload-token=([^;]+)/)
  if (!match) throw new Error(`Missing payload-token cookie in response: ${setCookieHeader}`)
  return match[1]
}

export function sessionStorageState(baseURL: string, token: string) {
  const url = new URL(baseURL)
  return {
    cookies: [{
      name: 'payload-token',
      value: token,
      domain: url.hostname,
      path: '/',
      expires: -1,
      httpOnly: true,
      secure: url.protocol === 'https:',
      sameSite: 'Lax' as const,
    }],
    origins: [],
  }
}

// Authenticates via the real 2-step MFA endpoints (/api/users/mfa/login -> /api/users/mfa/verify)
// using a real TOTP code (zero backdoors), caching the resulting genuine session cookie for the run.
export async function ensureMfaSessionToken(baseURL: string, role: E2eRole): Promise<string> {
  const state = readMfaState()
  const cached = state.sessions[role]
  if (cached) return cached

  const factor = await nextMfaFactor(role)
  const loginRes = await fetch(`${baseURL}/api/users/mfa/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseURL },
    body: JSON.stringify({ email: factor.email, password: factor.password }),
  })
  const loginBody = (await loginRes.json()) as { mfaRequired?: boolean; challenge?: string; error?: string }
  if (loginRes.status !== 200 || !loginBody.mfaRequired || !loginBody.challenge) {
    throw new Error(`Real MFA login step 1 failed for ${role} (${loginRes.status}): ${JSON.stringify(loginBody)}`)
  }

  const verifyRes = await fetch(`${baseURL}/api/users/mfa/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseURL },
    body: JSON.stringify({ challenge: loginBody.challenge, code: factor.code }),
  })
  const verifyBody = (await verifyRes.json()) as { ok?: boolean; error?: string }
  if (verifyRes.status !== 200 || !verifyBody.ok) {
    throw new Error(`Real MFA verify step 2 failed for ${role} (${verifyRes.status}): ${JSON.stringify(verifyBody)}`)
  }
  const token = parseSessionToken(verifyRes.headers.get('set-cookie') ?? '')
  const updated = readMfaState()
  updated.sessions[role] = token
  writeMfaState(updated)
  return token
}

// Installs a genuine MFA-authenticated session cookie on the Playwright page context.
export async function signInPageWithMfaSession(page: Page, role: E2eRole, baseURL = process.env.SITE_URL ?? 'http://127.0.0.1:3101'): Promise<string> {
  const token = await ensureMfaSessionToken(baseURL, role)
  await page.context().addCookies([{ name: 'payload-token', value: token, url: baseURL, httpOnly: true, sameSite: 'Lax' }])
  return token
}

// Creates a standalone APIRequestContext authenticated with a genuine MFA session cookie in its cookie jar.
export async function createMfaApiContext(
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string,
  role: E2eRole,
): Promise<APIRequestContext> {
  const token = await ensureMfaSessionToken(baseURL, role)
  return playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { Origin: baseURL },
    storageState: sessionStorageState(baseURL, token),
  })
}

// Enrolls a newly created user via the real MFA endpoints (/login -> /enroll-begin -> /enroll-verify)
// using a real TOTP code (zero backdoors) and installs their session cookie on the Playwright page.
export async function enrollAndSignInNewUser(
  page: Page,
  baseURL: string,
  email: string,
  password: string,
): Promise<void> {
  const loginRes = await fetch(`${baseURL}/api/users/mfa/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseURL },
    body: JSON.stringify({ email, password }),
  })
  const loginBody = (await loginRes.json()) as { mfaRequired?: boolean; enrollmentToken?: string }
  if (loginRes.status !== 200 || loginBody.mfaRequired !== false || !loginBody.enrollmentToken) {
    throw new Error(`Expected enrollmentToken for ${email} (${loginRes.status}): ${JSON.stringify(loginBody)}`)
  }
  const beginRes = await fetch(`${baseURL}/api/users/mfa/enroll-begin`, {
    method: 'GET',
    headers: { Authorization: `MFA ${loginBody.enrollmentToken}`, Origin: baseURL },
  })
  const beginBody = (await beginRes.json()) as { secret?: string }
  if (beginRes.status !== 200 || !beginBody.secret) {
    throw new Error(`enroll-begin failed for ${email} (${beginRes.status}): ${JSON.stringify(beginBody)}`)
  }
  const verifyRes = await fetch(`${baseURL}/api/users/mfa/enroll-verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `MFA ${loginBody.enrollmentToken}`, Origin: baseURL },
    body: JSON.stringify({ code: await previousStepTotp(beginBody.secret) }),
  })
  if (verifyRes.status !== 200) {
    throw new Error(`enroll-verify failed for ${email} (${verifyRes.status}): ${await verifyRes.text()}`)
  }
  const token = parseSessionToken(verifyRes.headers.get('set-cookie') ?? '')
  await page.context().addCookies([{ name: 'payload-token', value: token, url: baseURL, httpOnly: true, sameSite: 'Lax' }])
}

// Drives the real two-step /admin/login UI (credentials -> TOTP or one-time recovery code).
export async function signInViaMfaUi(page: Page, role: E2eRole): Promise<void> {
  const factor = await nextMfaFactor(role)
  await page.goto('/admin/login')
  await page.locator('#mfa-email').fill(factor.email)
  await page.locator('#mfa-password').fill(factor.password)
  await page.locator('button[type="submit"]').click()

  await expect(page.locator('#mfa-code')).toBeVisible()
  if (factor.mode === 'recovery') {
    await page.getByRole('tab').nth(1).click()
  }
  await page.locator('#mfa-code').fill(factor.code)
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/admin\/?$/)
}

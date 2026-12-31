import { isIP } from 'node:net'

// In-memory failure limiter with lockout for the MFA and email-test attack surface
// (password login, TOTP verification, enrollment verification, MFA password reset, test mail).
// Single-process deployments (this app's model) enforce lockouts in memory; lockouts are
// keyed by both (scope, identifier, ip) and IP-independent (scope, account) so spoofed or
// rotating IPs cannot bypass per-account lockouts.

interface AttemptRecord {
  failures: number
  lockedUntilMs: number | null
}

const records = new Map<string, AttemptRecord>()

export interface LimiterDecision {
  allowed: boolean
  retryAfterSeconds: number | null
}

export interface LimiterOptions {
  maxFailures: number
  /** Lockout duration in seconds after the failure budget is exhausted. */
  lockSeconds: number
}

export function checkRateLimit(key: string, options?: LimiterOptions): LimiterDecision {
  void options
  const record = records.get(key)
  if (record?.lockedUntilMs && record.lockedUntilMs > Date.now()) {
    return { allowed: false, retryAfterSeconds: Math.ceil((record.lockedUntilMs - Date.now()) / 1000) }
  }
  return { allowed: true, retryAfterSeconds: null }
}

export function checkRateLimits(keys: readonly string[], options: LimiterOptions): LimiterDecision {
  let maxRetry: number | null = null
  for (const key of keys) {
    const decision = checkRateLimit(key, options)
    if (!decision.allowed) {
      const retry = decision.retryAfterSeconds ?? options.lockSeconds
      maxRetry = maxRetry === null ? retry : Math.max(maxRetry, retry)
    }
  }
  return maxRetry === null ? { allowed: true, retryAfterSeconds: null } : { allowed: false, retryAfterSeconds: maxRetry }
}

export function recordFailure(key: string, { maxFailures, lockSeconds }: LimiterOptions): LimiterDecision {
  const record = records.get(key) ?? { failures: 0, lockedUntilMs: null }
  record.failures += 1
  if (record.failures >= maxFailures) {
    record.lockedUntilMs = Date.now() + lockSeconds * 1000
    record.failures = 0
  }
  records.set(key, record)
  if (record.lockedUntilMs && record.lockedUntilMs > Date.now()) {
    return { allowed: false, retryAfterSeconds: Math.ceil((record.lockedUntilMs - Date.now()) / 1000) }
  }
  return { allowed: true, retryAfterSeconds: null }
}

export function recordFailures(keys: readonly string[], options: LimiterOptions): LimiterDecision {
  let maxRetry: number | null = null
  for (const key of keys) {
    const decision = recordFailure(key, options)
    if (!decision.allowed) {
      const retry = decision.retryAfterSeconds ?? options.lockSeconds
      maxRetry = maxRetry === null ? retry : Math.max(maxRetry, retry)
    }
  }
  return maxRetry === null ? { allowed: true, retryAfterSeconds: null } : { allowed: false, retryAfterSeconds: maxRetry }
}

export function resetFailures(key: string): void {
  records.delete(key)
}

export function resetFailureKeys(keys: readonly string[]): void {
  for (const key of keys) {
    records.delete(key)
  }
}

// Aligned with src/proxy.ts: only trust x-real-ip when TRUST_REVERSE_PROXY === 'true'
// and it parses as a valid IP address; never trust attacker-controlled x-forwarded-for.
export function clientIp(headers: Headers): string {
  if (process.env.TRUST_REVERSE_PROXY !== 'true') return 'direct'
  const forwarded = headers.get('x-real-ip')?.trim() ?? ''
  return forwarded && isIP(forwarded) ? forwarded : 'direct'
}

export function limiterKey(scope: string, identifier: string, ip: string): string {
  return `${scope}:${identifier.trim().toLowerCase()}:${ip}`
}

export function accountLimiterKey(scope: string, identifier: string): string {
  return `${scope}:account:${identifier.trim().toLowerCase()}`
}

export function limiterKeys(scope: string, identifier: string, ip: string): string[] {
  const normalized = identifier.trim().toLowerCase()
  const ipScoped = limiterKey(scope, normalized, ip)
  return normalized ? [ipScoped, accountLimiterKey(scope, normalized)] : [ipScoped]
}

// Same shape as the previous Payload auth.maxLoginAttempts / lockTime semantics.
export const loginLimiter: LimiterOptions = { maxFailures: 5, lockSeconds: 900 }
export const codeLimiter: LimiterOptions = { maxFailures: 5, lockSeconds: 300 }
export const resetPasswordLimiter: LimiterOptions = { maxFailures: 5, lockSeconds: 900 }

export function resetRateLimitsForTests(): void {
  records.clear()
}

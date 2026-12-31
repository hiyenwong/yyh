import type { NextConfig } from 'next'

export type HeaderRule = Awaited<ReturnType<NonNullable<NextConfig['headers']>>>[number]

const ADMIN_SOURCE = '/admin/:path*'
const COLOR_SCHEME_HINT = 'sec-ch-prefers-color-scheme'
const CLIENT_HINT_KEYS = new Set(['accept-ch', 'critical-ch'])

function isAdminScopedSource(source: string): boolean {
  return source === '/admin' || source.startsWith('/admin/')
}

function splitVaryColorScheme(value: string): { kept: string | null; extracted: string | null } {
  const tokens = value
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean)
  const extracted: string[] = []
  const kept: string[] = []
  for (const token of tokens) {
    if (token.toLowerCase() === COLOR_SCHEME_HINT) extracted.push(token)
    else kept.push(token)
  }
  return {
    kept: kept.length > 0 ? kept.join(', ') : null,
    extracted: extracted.length > 0 ? extracted.join(', ') : null,
  }
}

/**
 * Moves Payload's catch-all color-scheme Client Hints headers (`Accept-CH`, `Critical-CH`,
 * and `Vary: Sec-CH-Prefers-Color-Scheme`) onto `/admin/:path*` so public pages, APIs,
 * and static assets never trigger Chromium's Critical-CH navigation restart or split caches.
 * Next.js automatically applies `basePath` to each rule's `source`.
 */
export function scopeClientHintHeadersToAdmin(rules: HeaderRule[]): HeaderRule[] {
  const scoped: HeaderRule[] = []
  const adminHeaders = new Map<string, { key: string; value: string }>()

  for (const rule of rules) {
    if (isAdminScopedSource(rule.source)) {
      scoped.push(rule)
      continue
    }
    const keptHeaders: HeaderRule['headers'] = []
    for (const header of rule.headers) {
      const lower = header.key.toLowerCase()
      if (CLIENT_HINT_KEYS.has(lower)) {
        if (!adminHeaders.has(lower)) adminHeaders.set(lower, header)
        continue
      }
      if (lower === 'vary') {
        const { kept, extracted } = splitVaryColorScheme(header.value)
        if (extracted && !adminHeaders.has('vary')) {
          adminHeaders.set('vary', { key: header.key, value: extracted })
        }
        if (kept) keptHeaders.push({ key: header.key, value: kept })
        continue
      }
      keptHeaders.push(header)
    }
    // Next.js rejects header rules whose `headers` array is empty.
    if (keptHeaders.length > 0) scoped.push({ ...rule, headers: keptHeaders })
  }

  if (adminHeaders.size > 0) {
    scoped.push({ source: ADMIN_SOURCE, headers: [...adminHeaders.values()] })
  }
  return scoped
}

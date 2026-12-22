export class MinuteBudget {
  private minute = -1
  private readonly counts = new Map<string, number>()

  constructor(private readonly maximum: number) {}

  consume(client: string, now = Date.now()): boolean {
    const minute = Math.floor(now / 60_000)
    if (minute !== this.minute) {
      this.minute = minute
      this.counts.clear()
    }
    const key = this.counts.size < 10_000 || this.counts.has(client) ? client : 'overflow'
    const count = this.counts.get(key) ?? 0
    if (count >= this.maximum) return false
    this.counts.set(key, count + 1)
    return true
  }
}

export function publicCsp(nonce: string, frameAncestors: "'none'" | "'self'" = "'none'"): string {
  const upgradeInsecure = (process.env.SITE_URL ?? '').startsWith('https:')
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
    ...(upgradeInsecure ? ['upgrade-insecure-requests'] : []),
  ].join(';')
}

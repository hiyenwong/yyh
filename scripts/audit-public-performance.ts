import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

type Audit = {
  numericValue?: number
  details?: { items?: { resourceType: string; transferSize: number }[] }
}
type Report = { audits: Record<string, Audit> }

const [baseUrl = 'http://127.0.0.1:3001', ...routes] = process.argv.slice(2)
const paths = routes.length ? routes : ['/en', '/zh', '/en/works', '/en/works/circle']
const results = 'test-results/lighthouse'
mkdirSync(results, { recursive: true })

for (const path of paths) {
  const url = new URL(path, baseUrl)
  const name = url.pathname.replace(/^\/|\/$/g, '').replaceAll('/', '-')
  const filename = join(results, `${name || 'home'}.json`)
  const launch = spawnSync('lighthouse', [
    url.href, '--only-categories=performance', '--chrome-flags=--headless',
    '--output=json', `--output-path=${filename}`, '--quiet',
  ], { stdio: 'inherit' })
  if (launch.error || launch.status !== 0) throw launch.error ?? new Error(`Lighthouse failed for ${url.href}`)
  const { audits }: Report = JSON.parse(readFileSync(filename, 'utf8'))
  const summary = audits['resource-summary']?.details?.items ?? []
  const home = /^\/(en|zh)\/?$/.test(url.pathname)
  const metrics = [
    { name: 'LCP ms', value: audits['largest-contentful-paint']?.numericValue, limit: 2500 },
    { name: 'FCP ms', value: audits['first-contentful-paint']?.numericValue, limit: 1500 },
    { name: 'TBT ms', value: audits['total-blocking-time']?.numericValue, limit: 200 },
    { name: 'CLS', value: audits['cumulative-layout-shift']?.numericValue, limit: 0.1 },
    { name: 'JS KiB transferred', value: (summary.find((item) => item.resourceType === 'script')?.transferSize ?? 0) / 1024, limit: home ? 150 : 300 },
    { name: 'CSS KiB transferred', value: (summary.find((item) => item.resourceType === 'stylesheet')?.transferSize ?? 0) / 1024, limit: home ? 30 : 50 },
  ]
  for (const { name, value, limit } of metrics) {
    const passes = value !== undefined && Number.isFinite(value) && value < limit
    process.stdout.write(`${passes ? 'PASS' : 'FAIL'} ${path} ${name} ${value?.toFixed(2) ?? 'missing'} < ${limit}\n`)
    if (!passes) process.exitCode = 1
  }
}

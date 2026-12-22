import { execFileSync } from 'node:child_process'

export function shortCommit(directory: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    // Git is optional: a build from an exported archive still shows its version.
    return ''
  }
}

export function releaseLabel(version: string | undefined, commit: string | undefined): string {
  if (!version) return '—'
  return commit ? `v${version} · ${commit}` : `v${version}`
}

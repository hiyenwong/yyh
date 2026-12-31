import {
  packArtifact,
  scanDirectoryForLeaks,
  validateBasePath,
  verifyArtifact,
  verifyStagingSymlinks,
} from './lib/deploy-artifact.ts'

function parseFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${token}`)
    }
    const key = token.slice(2)
    const value = argv[i + 1]
    if (value === undefined) {
      throw new Error(`Missing value for flag --${key}`)
    }
    flags[key] = value
    i += 1
  }
  return flags
}

function requireFlag(flags: Record<string, string>, key: string): string {
  const value = flags[key]
  if (value === undefined) {
    throw new Error(`Missing required flag --${key}`)
  }
  return value
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)

  if (command === 'validate-base-path') {
    const raw = rest[0] ?? ''
    validateBasePath(raw)
    return
  }

  if (command === 'pack') {
    const flags = parseFlags(rest)
    const manifest = await packArtifact({
      nextDir: requireFlag(flags, 'next-dir'),
      outputTar: requireFlag(flags, 'output-tar'),
      outputManifest: requireFlag(flags, 'output-manifest'),
      gitSha: requireFlag(flags, 'git-sha'),
      basePath: flags['base-path'] ?? '',
      nodeVersion: requireFlag(flags, 'node-version'),
      pnpmVersion: requireFlag(flags, 'pnpm-version'),
    })
    process.stdout.write(`${JSON.stringify(manifest)}\n`)
    return
  }

  if (command === 'scan-leaks') {
    const targetDir = rest[0]
    if (!targetDir) throw new Error('Usage: deploy-artifact.ts scan-leaks <dir>')
    const matches = await scanDirectoryForLeaks(targetDir)
    if (matches.length > 0) {
      const summary = matches.map((m) => `  - ${m.file}: matched "${m.pattern}"`).join('\n')
      throw new Error(`Found forbidden CI build values in artifact:\n${summary}`)
    }
    return
  }

  if (command === 'verify') {
    const flags = parseFlags(rest)
    const result = await verifyArtifact({
      tarPath: requireFlag(flags, 'tar'),
      manifestPath: requireFlag(flags, 'manifest'),
      expectedSha256: requireFlag(flags, 'sha256'),
      expectedGitSha: requireFlag(flags, 'git-sha'),
      expectedBasePath: flags['base-path'] ?? '',
      stagingDir: requireFlag(flags, 'staging-dir'),
      rootDir: requireFlag(flags, 'root-dir'),
    })
    process.stdout.write(`${JSON.stringify(result)}\n`)
    return
  }

  if (command === 'check-symlinks') {
    const flags = parseFlags(rest)
    await verifyStagingSymlinks(
      requireFlag(flags, 'dir'),
      requireFlag(flags, 'root-dir'),
    )
    return
  }

  throw new Error(
    `Unknown command "${command ?? ''}". Expected one of: validate-base-path, pack, scan-leaks, verify, check-symlinks`,
  )
}

main().catch((error: unknown) => {
  process.stderr.write(`[deploy-artifact] ERROR: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})

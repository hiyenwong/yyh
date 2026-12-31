import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chmod, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeFileSha256,
  packArtifact,
  scanDirectoryForLeaks,
  validateBasePath,
  verifyArtifact,
} from '../../scripts/lib/deploy-artifact'

const SAMPLE_SHA = 'efa6cb4edfe4ed5b13f1cd818863a34ee6bd3419'
const OTHER_SHA = 'f7d2eee7dd04a2eced34f6696e29e81214f14e1f'
const REPO_ROOT = resolve(process.cwd())

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function createFakeBuiltNextDir(
  rootDir: string,
  options: {
    basePath?: string
    buildId?: string
    extraFiles?: Record<string, string>
    symlinks?: Record<string, string>
  } = {},
): Promise<string> {
  const basePath = options.basePath ?? '/yyh'
  const buildId = options.buildId ?? 'test-build-id-001'
  const nextDir = join(rootDir, '.next')
  await mkdir(join(nextDir, 'server'), { recursive: true })
  await mkdir(join(nextDir, 'static'), { recursive: true })
  await mkdir(join(nextDir, 'cache'), { recursive: true })
  await mkdir(join(nextDir, 'node_modules', '@libsql'), { recursive: true })

  await writeFile(join(nextDir, 'BUILD_ID'), `${buildId}\n`, 'utf8')
  await writeFile(join(nextDir, 'routes-manifest.json'), JSON.stringify({ version: 3, basePath }), 'utf8')
  await writeFile(join(nextDir, 'cache', 'should-be-excluded.txt'), 'ci-dummy-payload-secret', 'utf8')
  await writeFile(join(nextDir, 'server', 'app.js'), 'export const ok = true\n', 'utf8')

  for (const [relPath, content] of Object.entries(options.extraFiles ?? {})) {
    const full = join(nextDir, relPath)
    await mkdir(resolve(full, '..'), { recursive: true })
    await writeFile(full, content, 'utf8')
  }

  // Create target package inside rootDir/node_modules/.pnpm/...
  const sharpPkgDir = join(rootDir, 'node_modules', '.pnpm', 'sharp@0.34.5', 'node_modules', 'sharp')
  const libsqlPkgDir = join(rootDir, 'node_modules', '.pnpm', '@libsql+client@0.14.0', 'node_modules', '@libsql', 'client')
  await mkdir(sharpPkgDir, { recursive: true })
  await mkdir(libsqlPkgDir, { recursive: true })
  await writeFile(join(sharpPkgDir, 'index.js'), 'module.exports = {}\n', 'utf8')
  await writeFile(join(libsqlPkgDir, 'index.js'), 'module.exports = {}\n', 'utf8')

  if (options.symlinks) {
    for (const [relLink, target] of Object.entries(options.symlinks)) {
      const fullLink = join(nextDir, relLink)
      await mkdir(resolve(fullLink, '..'), { recursive: true })
      await symlink(target, fullLink)
    }
  } else {
    await symlink('../../node_modules/.pnpm/sharp@0.34.5/node_modules/sharp', join(nextDir, 'node_modules', 'sharp-abc123'))
    await symlink(
      '../../../node_modules/.pnpm/@libsql+client@0.14.0/node_modules/@libsql/client',
      join(nextDir, 'node_modules', '@libsql', 'client-def456'),
    )
  }

  return nextDir
}

interface DeployFixtureOptions {
  serviceManager?: 'pm2' | 'systemd'
  failFirstRestart?: boolean
  pruneOldDependency?: boolean
  signalAt?: 'staging' | 'published' | 'switch'
}

async function setupDeployFixture(options: DeployFixtureOptions = {}) {
  const work = await makeTempDir('yyh-deploy-fixture-')
  const repo = join(work, 'repo')
  const oldRelease = join(work, 'releases', OTHER_SHA)
  const binDir = join(work, 'fake-bin')
  await mkdir(binDir, { recursive: true })
  await mkdir(join(repo, 'scripts', 'lib'), { recursive: true })
  await mkdir(join(work, 'data', 'media'), { recursive: true })
  await writeFile(join(work, 'data', 'yyh.db'), 'shared-db')
  await writeFile(join(work, 'data', 'deployed-sha'), OTHER_SHA)
  await writeFile(join(work, '.env'), '# shared config, excluded from releases\n')
  for (const rel of ['deploy.sh', 'deploy-artifact.ts', 'lib/deploy-artifact.ts']) {
    await writeFile(join(repo, 'scripts', rel), await readFile(join(REPO_ROOT, 'scripts', rel)))
  }
  const deployShPath = join(repo, 'scripts', 'deploy.sh')
  await writeFile(join(repo, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module' }))
  execFileSync('git', ['init', '-q'], { cwd: repo })
  execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'add', 'package.json'], { cwd: repo })
  execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', 'commit', '-qm', 'fixture'], { cwd: repo })
  execFileSync('git', ['remote', 'add', 'origin', repo], { cwd: repo })
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
  const artifactWork = await makeTempDir('yyh-artifact-src-')
  const nextDir = await createFakeBuiltNextDir(artifactWork, { buildId: 'new-build-id' })
  const tarPath = join(artifactWork, 'new.tar.gz')
  const manifestPath = join(artifactWork, 'manifest.json')
  const manifest = await packArtifact({ nextDir, outputTar: tarPath, outputManifest: manifestPath, gitSha: headSha, basePath: '/yyh', nodeVersion: '24.22.3', pnpmVersion: '10.31.0' })
  // Both releases have independent node_modules; installing in repo may remove old packages.
  await createFakeBuiltNextDir(repo, { buildId: 'stale-repo-build' })
  await createFakeBuiltNextDir(oldRelease, { buildId: 'old-build-id' })
  for (const root of [repo, oldRelease]) {
    await mkdir(join(root, 'node_modules', 'old-dep'), { recursive: true })
    await writeFile(join(root, 'node_modules', 'old-dep', 'index.js'), 'old dependency')
  }
  await symlink('../../node_modules/old-dep', join(oldRelease, '.next', 'node_modules', 'old-dep'))
  await symlink(`releases/${OTHER_SHA}`, join(work, 'current'))
  await mkdir(join(repo, 'data'), { recursive: true })
  await writeFile(join(repo, 'data', 'must-not-copy'), 'shared')
  await writeFile(join(repo, '.env'), 'STALE_REPO_ENV=excluded\n')
  const eventLog = join(work, 'events.log')
  const restartCounter = join(work, 'restart.count')
  const realNode = process.execPath
  async function executable(name: string, body: string) {
    await writeFile(join(binDir, name), `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`)
    await chmod(join(binDir, name), 0o755)
  }
  await executable('pnpm', `
if [[ "\${1:-}" == exec && "\${2:-}" == node ]]; then
  shift 2
  if [[ "\${2:-}" == verify && "${options.signalAt ?? ''}" == staging ]]; then
    kill -TERM "$PPID"; sleep 0.1; exit 0
  fi
  if [[ "\${2:-}" == check-symlinks && "$*" == *"${headSha}"* && "${options.signalAt ?? ''}" == published ]]; then
    kill -TERM "$PPID"; sleep 0.1
  fi
  exec "${realNode}" "$@"
elif [[ "\${1:-}" == install ]]; then
  echo pnpm:install >> "${eventLog}"
  ${options.pruneOldDependency ? 'rm -rf "$PWD/node_modules/old-dep"' : ':'}
elif [[ "\${1:-}" == archive:backup && "\${2:-}" == create ]]; then
  mkdir -p "$3"; echo "pnpm:backup:$3" >> "${eventLog}"
elif [[ "\${1:-}" == archive:backup && "\${2:-}" == prune ]]; then
  echo pnpm:prune >> "${eventLog}"
elif [[ "\${1:-}" == payload && "\${2:-}" == migrate ]]; then
  echo pnpm:migrate >> "${eventLog}"
else
  echo "unexpected pnpm command: $*" >> "${eventLog}"; exit 97
fi`)
  for (const manager of ['pm2', 'systemctl']) {
    const operation = manager === 'pm2' ? 'reload' : 'restart'
    await executable(manager, `
if [[ "\${1:-}" == ${operation} ]]; then
  count=0; [[ ! -f "${restartCounter}" ]] || count="$(cat "${restartCounter}")"
  count=$((count + 1)); echo "$count" > "${restartCounter}"
  bid="$(cat "${work}/current/.next/BUILD_ID" | tr -d '\\n')"
  if [[ "${options.failFirstRestart ? 'yes' : 'no'}" == yes && "$count" == 1 ]]; then
    echo "${manager}:${operation}:$bid:fail" >> "${eventLog}"; exit 1
  fi
  echo "${manager}:${operation}:$bid" >> "${eventLog}"
fi`)
  }
  await executable('sudo', 'exec "$@"')
  if (options.signalAt === 'switch') {
    const realLn = execFileSync('which', ['ln'], { encoding: 'utf8' }).trim()
    await executable('ln', `"${realLn}" "$@"\nkill -TERM "$PPID"; sleep 0.1`)
  }
  return { work, repo, oldRelease, binDir, deployShPath, tarPath, manifestPath, manifest, eventLog, headSha, serviceManager: options.serviceManager ?? 'pm2' }
}

type Fixture = Awaited<ReturnType<typeof setupDeployFixture>>
function artifactArgs(f: Fixture) {
  return ['--ref', f.headSha, '--artifact', f.tarPath, '--artifact-manifest', f.manifestPath, '--artifact-sha256', f.manifest.tarSha256]
}
async function runDeployScript(f: Fixture, port: number, extraEnv: Record<string, string> = {}, args = artifactArgs(f)) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolveRun, rejectRun) => {
    const child = spawn('bash', [f.deployShPath, ...args], {
      cwd: f.repo,
      env: { ...process.env, PATH: `${f.binDir}:${process.env.PATH ?? ''}`, APP_ROOT: f.work,
        APP_ENV: 'production', CONTENT_SOURCE: 'payload', DATABASE_URL: `file:${f.work}/data/yyh.db`, MEDIA_DIR: `${f.work}/data/media`,
        SITE_URL: `http://127.0.0.1:${port}/yyh`, PAYLOAD_SECRET: 'test-payload-secret-0123456789abcdef', PREVIEW_SECRET: 'test-preview-secret-fedcba9876543210',
        SERVICE_MANAGER: f.serviceManager, SERVICE_NAME: 'yyh', HEALTH_URL: `http://127.0.0.1:${port}/yyh/api/health`, HEALTH_TIMEOUT_SECONDS: '1', HEALTH_ROLLBACK_TIMEOUT_SECONDS: '1', ...extraEnv },
    })
    let stdout = ''; let stderr = ''
    child.stdout.on('data', (b: Buffer) => { stdout += b.toString() })
    child.stderr.on('data', (b: Buffer) => { stderr += b.toString() })
    child.on('error', rejectRun)
    child.on('close', (status) => resolveRun({ status, stdout, stderr }))
  })
}

async function withHealth(f: Fixture, behavior: 'ok' | 'old-only' | 'fail', run: (port: number) => Promise<void>) {
  const server = createServer(async (_req, res) => {
    const old = (await readFile(join(f.work, 'current', '.next', 'BUILD_ID'), 'utf8')).trim() === 'old-build-id'
    res.writeHead(behavior === 'ok' || (behavior === 'old-only' && old) ? 200 : 503, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ status: behavior === 'ok' || (behavior === 'old-only' && old) ? 'ok' : 'error' }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try { await run((server.address() as AddressInfo).port) } finally {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

describe('validateBasePath', () => {
  it('accepts empty string and valid slash-prefixed paths', () => {
    expect(validateBasePath('')).toBe('')
    expect(validateBasePath('/yyh')).toBe('/yyh')
    expect(validateBasePath('/v2/yyh-archive_1.0')).toBe('/v2/yyh-archive_1.0')
  })

  it('rejects malformed, trailing-slash, shell-injection, and traversal paths', () => {
    for (const bad of ['/', 'yyh', '/yyh/', '/yyh//sub', '/yyh;rm -rf /', '/yyh$(id)', '/..', '/yyh/../etc', '/.']) {
      expect(() => validateBasePath(bad)).toThrow()
    }
  })
})

describe('zero-leak CI scan', () => {
  it('passes when unpacked artifact excludes .next/cache and contains no forbidden CI values', async () => {
    const work = await makeTempDir('yyh-leak-ok-')
    const nextDir = await createFakeBuiltNextDir(work, { basePath: '/yyh' })
    const tarPath = join(work, 'artifact.tar.gz')
    const manifestPath = join(work, 'manifest.json')

    await packArtifact({
      nextDir,
      outputTar: tarPath,
      outputManifest: manifestPath,
      gitSha: SAMPLE_SHA,
      basePath: '/yyh',
      nodeVersion: '24.22.3',
      pnpmVersion: '10.31.0',
    })

    const unpacked = join(work, 'unpacked')
    await mkdir(unpacked, { recursive: true })
    execFileSync('tar', ['-xzf', tarPath, '-C', unpacked])

    const matches = await scanDirectoryForLeaks(unpacked)
    expect(matches).toEqual([])
  })

  it('detects forbidden CI secrets/URLs/db names in unpacked artifacts (negative test)', async () => {
    const work = await makeTempDir('yyh-leak-bad-')
    const nextDir = await createFakeBuiltNextDir(work, {
      basePath: '/yyh',
      extraFiles: {
        'server/leaked-secret.js': 'const s = "ci-dummy-payload-secret-0123456789abcdef"\n',
        'server/leaked-url.js': 'const u = "https://ci.example.com/yyh"\n',
        'server/leaked-db.js': 'const d = "file:./data/ci-build.db"\n',
        'server/leaked-preview.js': 'const p = "ci-dummy-preview-secret-0123456789abcdef"\n',
      },
    })
    const tarPath = join(work, 'artifact.tar.gz')
    const manifestPath = join(work, 'manifest.json')

    await packArtifact({
      nextDir,
      outputTar: tarPath,
      outputManifest: manifestPath,
      gitSha: SAMPLE_SHA,
      basePath: '/yyh',
      nodeVersion: '24.22.3',
      pnpmVersion: '10.31.0',
    })

    const unpacked = join(work, 'unpacked')
    await mkdir(unpacked, { recursive: true })
    execFileSync('tar', ['-xzf', tarPath, '-C', unpacked])

    const matches = await scanDirectoryForLeaks(unpacked)
    expect(matches.map((m) => m.pattern).sort()).toEqual([
      'ci-build.db',
      'ci-dummy-payload-secret',
      'ci-dummy-preview-secret',
      'ci.example.com',
    ])
  })
})

describe('five-fold artifact verification', () => {
  it('accepts a valid artifact and leaves verified .next.staging in place', async () => {
    const work = await makeTempDir('yyh-verify-ok-')
    const nextDir = await createFakeBuiltNextDir(work, { basePath: '/yyh', buildId: 'valid-build-42' })
    const tarPath = join(work, 'artifact.tar.gz')
    const manifestPath = join(work, 'manifest.json')

    const manifest = await packArtifact({
      nextDir,
      outputTar: tarPath,
      outputManifest: manifestPath,
      gitSha: SAMPLE_SHA,
      basePath: '/yyh',
      nodeVersion: '24.22.3',
      pnpmVersion: '10.31.0',
    })

    const stagingDir = join(work, '.next.staging')
    const result = await verifyArtifact({
      tarPath,
      manifestPath,
      expectedSha256: manifest.tarSha256,
      expectedGitSha: SAMPLE_SHA,
      expectedBasePath: '/yyh',
      stagingDir,
      rootDir: work,
    })

    expect(result.buildId).toBe('valid-build-42')
    expect(result.manifest.gitSha).toBe(SAMPLE_SHA)
    expect((await readFile(join(stagingDir, 'BUILD_ID'), 'utf8')).trim()).toBe('valid-build-42')
  })

  it('Scenario 1: rejects tampered tarball SHA-256', async () => {
    const work = await makeTempDir('yyh-verify-sha-')
    const nextDir = await createFakeBuiltNextDir(work)
    const tarPath = join(work, 'artifact.tar.gz')
    const manifestPath = join(work, 'manifest.json')

    const manifest = await packArtifact({
      nextDir,
      outputTar: tarPath,
      outputManifest: manifestPath,
      gitSha: SAMPLE_SHA,
      basePath: '/yyh',
      nodeVersion: '24.22.3',
      pnpmVersion: '10.31.0',
    })

    const originalBytes = await readFile(tarPath)
    await writeFile(tarPath, Buffer.concat([originalBytes, Buffer.from('tamper')]))

    await expect(
      verifyArtifact({
        tarPath,
        manifestPath,
        expectedSha256: manifest.tarSha256,
        expectedGitSha: SAMPLE_SHA,
        expectedBasePath: '/yyh',
        stagingDir: join(work, '.next.staging'),
        rootDir: work,
      }),
    ).rejects.toThrow(/SHA-256 mismatch/)
  })

  it('Scenario 2: rejects mismatched gitSha', async () => {
    const work = await makeTempDir('yyh-verify-gitsha-')
    const nextDir = await createFakeBuiltNextDir(work)
    const tarPath = join(work, 'artifact.tar.gz')
    const manifestPath = join(work, 'manifest.json')

    const manifest = await packArtifact({
      nextDir,
      outputTar: tarPath,
      outputManifest: manifestPath,
      gitSha: SAMPLE_SHA,
      basePath: '/yyh',
      nodeVersion: '24.22.3',
      pnpmVersion: '10.31.0',
    })

    await expect(
      verifyArtifact({
        tarPath,
        manifestPath,
        expectedSha256: manifest.tarSha256,
        expectedGitSha: OTHER_SHA,
        expectedBasePath: '/yyh',
        stagingDir: join(work, '.next.staging'),
        rootDir: work,
      }),
    ).rejects.toThrow(/gitSha mismatch/)
  })

  it('Scenario 3: rejects mismatched basePath (both manifest and routes-manifest.json)', async () => {
    const work = await makeTempDir('yyh-verify-basepath-')
    const nextDir = await createFakeBuiltNextDir(work, { basePath: '/yyh' })
    const tarPath = join(work, 'artifact.tar.gz')
    const manifestPath = join(work, 'manifest.json')

    const manifest = await packArtifact({
      nextDir,
      outputTar: tarPath,
      outputManifest: manifestPath,
      gitSha: SAMPLE_SHA,
      basePath: '/yyh',
      nodeVersion: '24.22.3',
      pnpmVersion: '10.31.0',
    })

    await expect(
      verifyArtifact({
        tarPath,
        manifestPath,
        expectedSha256: manifest.tarSha256,
        expectedGitSha: SAMPLE_SHA,
        expectedBasePath: '',
        stagingDir: join(work, '.next.staging'),
        rootDir: work,
      }),
    ).rejects.toThrow(/basePath mismatch/)

    const forgedManifest = { ...manifest, basePath: '' }
    await writeFile(manifestPath, JSON.stringify(forgedManifest), 'utf8')
    await expect(
      verifyArtifact({
        tarPath,
        manifestPath,
        expectedSha256: manifest.tarSha256,
        expectedGitSha: SAMPLE_SHA,
        expectedBasePath: '',
        stagingDir: join(work, '.next.staging'),
        rootDir: work,
      }),
    ).rejects.toThrow(/routes-manifest\.json basePath mismatch/)
  })

  it('Scenario 4: rejects absolute, escaping-relative, and dangling symlinks in .next.staging/node_modules', async () => {
    const badCases: Array<{ name: string; target: string; expectedError: RegExp }> = [
      {
        name: 'absolute symlink',
        target: '/etc/hosts',
        expectedError: /Absolute symlink is forbidden/,
      },
      {
        name: 'escaping relative symlink outside node_modules',
        target: '../../outside-secret.txt',
        expectedError: /escapes node_modules/,
      },
      {
        name: 'dangling symlink',
        target: '../../node_modules/.pnpm/does-not-exist@1.0.0/node_modules/missing',
        expectedError: /Dangling symlink/,
      },
    ]

    for (const testCase of badCases) {
      const work = await makeTempDir('yyh-verify-symlink-')
      await writeFile(join(work, 'outside-secret.txt'), 'secret', 'utf8')
      const nextDir = await createFakeBuiltNextDir(work, {
        symlinks: {
          'node_modules/bad-link': testCase.target,
        },
      })
      const tarPath = join(work, 'artifact.tar.gz')
      const manifestPath = join(work, 'manifest.json')
      const manifest = await packArtifact({
        nextDir,
        outputTar: tarPath,
        outputManifest: manifestPath,
        gitSha: SAMPLE_SHA,
        basePath: '/yyh',
        nodeVersion: '24.22.3',
        pnpmVersion: '10.31.0',
      })

      await expect(
        verifyArtifact({
          tarPath,
          manifestPath,
          expectedSha256: manifest.tarSha256,
          expectedGitSha: SAMPLE_SHA,
          expectedBasePath: '/yyh',
          stagingDir: join(work, '.next.staging'),
          rootDir: work,
        }),
        testCase.name,
      ).rejects.toThrow(testCase.expectedError)
    }
  })
})


describe('release artifact deployment', () => {
  async function assertUnchanged(f: Fixture) {
    expect(await readlink(join(f.work, 'current'))).toBe(`releases/${OTHER_SHA}`)
    expect(await readdir(join(f.work, 'releases'))).toEqual([OTHER_SHA])
    expect((await readdir(f.work)).filter((name) => name.startsWith('.current.tmp.'))).toEqual([])
    expect(await readFile(join(f.work, 'data', 'deployed-sha'), 'utf8')).toBe(OTHER_SHA)
    for (const stale of ['.next.staging', '.next.prev']) {
      await expect(readFile(join(f.repo, stale))).rejects.toThrow()
    }
  }

  it('requires all three artifact inputs and never calls host next build', async () => {
    const f = await setupDeployFixture()
    const full = artifactArgs(f)
    for (const flag of ['', '--artifact', '--artifact-manifest', '--artifact-sha256']) {
      const args = flag ? full.filter((_, i) => i !== full.indexOf(flag) && i !== full.indexOf(flag) + 1) : []
      const result = await runDeployScript(f, 39999, {}, args)
      expect(result.status, result.stderr).not.toBe(0)
      expect(result.stderr).toContain('must all be provided')
      await expect(readFile(f.eventLog)).rejects.toThrow()
      await assertUnchanged(f)
    }
  })

  it('activates a self-contained release, records SHA and protects current/previous during prune', async () => {
    const f = await setupDeployFixture()
    await mkdir(join(f.work, 'releases', 'expendable'))
    await withHealth(f, 'ok', async (port) => {
      const result = await runDeployScript(f, port, { RELEASE_KEEP: '1' })
      expect(result.status, result.stdout + result.stderr).toBe(0)
    })
    const release = join(f.work, 'releases', f.headSha)
    expect(await readlink(join(f.work, 'current'))).toBe(`releases/${f.headSha}`)
    expect((await readFile(join(release, '.next', 'BUILD_ID'), 'utf8')).trim()).toBe('new-build-id')
    expect(await readFile(join(f.work, 'data', 'deployed-sha'), 'utf8')).toBe(f.headSha + '\n')
    expect((await readdir(join(f.work, 'releases'))).sort()).toEqual([OTHER_SHA, f.headSha].sort())
    for (const excluded of ['data', '.env', '.env.production', '.next.staging', '.next.prev', '.git']) {
      expect(await readdir(release)).not.toContain(excluded)
    }
    await rm(join(f.repo, 'node_modules'), { recursive: true })
    const dependency = await realpath(join(release, '.next', 'node_modules', 'sharp-abc123'))
    expect(dependency.startsWith(await realpath(join(release, 'node_modules')) + '/')).toBe(true)
    await expect(readFile(join(dependency, 'index.js'), 'utf8')).resolves.toContain('module.exports')
    expect(await readdir(f.repo)).not.toContain('.next.staging')
    expect(await readdir(f.repo)).not.toContain('.next.prev')
    const events = await readFile(f.eventLog, 'utf8')
    expect(events).toContain('pnpm:prune')
    expect(events).not.toContain('unexpected')
  })

  it.each(['pm2', 'systemd'] as const)('rolls back first restart failure (%s), probes recovery and reports unmigrated DB', async (serviceManager) => {
    const f = await setupDeployFixture({ serviceManager, failFirstRestart: true })
    await withHealth(f, 'ok', async (port) => {
      const result = await runDeployScript(f, port)
      expect(result.status, result.stdout + result.stderr).not.toBe(0)
      expect(result.stderr).toContain('Initial service restart failed')
      expect(result.stdout).toContain('Rollback health probe passed')
      expect(result.stderr).toContain('Database migrations (payload migrate) were NOT automatically rolled back')
      expect(result.stderr).toContain(join(f.work, 'data', 'backups', 'pre-deploy-'))
    })
    await assertUnchanged(f)
    const events = await readFile(f.eventLog, 'utf8')
    expect(events).toContain('new-build-id:fail')
    expect(events).toContain('old-build-id')
  }, 15_000)

  it.each(['old-only', 'fail'] as const)('rolls back health failure and honestly reports %s recovery after repo dependencies change', async (behavior) => {
    const f = await setupDeployFixture({ pruneOldDependency: true })
    await withHealth(f, behavior, async (port) => {
      const result = await runDeployScript(f, port)
      expect(result.status, result.stdout + result.stderr).not.toBe(0)
      expect(result.stderr).toContain('Database migrations (payload migrate) were NOT automatically rolled back')
      if (behavior === 'old-only') expect(result.stdout).toContain('Rollback health probe passed')
      else expect(result.stderr).toContain('NOT confirmed')
    })
    await assertUnchanged(f)
    expect(await realpath(join(f.oldRelease, '.next', 'node_modules', 'old-dep'))).toBe(await realpath(join(f.oldRelease, 'node_modules', 'old-dep')))
    await expect(readFile(join(f.repo, 'node_modules', 'old-dep', 'index.js'))).rejects.toThrow()
  }, 15_000)

  it.each(['sha256', 'gitSha', 'manifest-basePath', 'routes-basePath', 'build-id', 'absolute', 'repo-link', 'escape', 'dangling'])(
    'rejects invalid %s before backup/migration/switch and cleans staging', async (kind) => {
      const f = await setupDeployFixture()
      let expectedHash = f.manifest.tarSha256
      if (kind === 'sha256') {
        expectedHash = '0'.repeat(64)
      } else if (kind === 'gitSha' || kind === 'manifest-basePath') {
        await writeFile(f.manifestPath, JSON.stringify({ ...f.manifest, ...(kind === 'gitSha' ? { gitSha: OTHER_SHA } : { basePath: '' }) }))
      } else {
        const unpacked = await makeTempDir('yyh-bad-artifact-')
        execFileSync('tar', ['-xzf', f.tarPath, '-C', unpacked])
        if (kind === 'routes-basePath') await writeFile(join(unpacked, 'routes-manifest.json'), JSON.stringify({ basePath: '' }))
        else if (kind === 'build-id') await rm(join(unpacked, 'BUILD_ID'))
        else {
          const target = kind === 'absolute' ? join(f.repo, 'node_modules', 'old-dep')
            : kind === 'repo-link' ? '../../../../repo/node_modules/old-dep'
              : kind === 'escape' ? '../../package.json' : '../../node_modules/missing-package'
          await symlink(target, join(unpacked, 'node_modules', 'bad'))
        }
        execFileSync('tar', ['-czf', f.tarPath, '-C', unpacked, '.'])
        expectedHash = await computeFileSha256(f.tarPath)
        await writeFile(f.manifestPath, JSON.stringify({ ...f.manifest, tarSha256: expectedHash }))
      }
      const args = artifactArgs(f)
      args[args.length - 1] = expectedHash
      const result = await runDeployScript(f, 39999, {}, args)
      expect(result.status, result.stdout + result.stderr).not.toBe(0)
      const events = await readFile(f.eventLog, 'utf8')
      expect(events.trim()).toBe('pnpm:install')
      await assertUnchanged(f)
    }, 15_000,
  )

  it.each(['staging', 'published', 'switch'] as const)('cleans SIGTERM at %s without damaging current or previous release', async (signalAt) => {
    const f = await setupDeployFixture({ signalAt })
    const result = await runDeployScript(f, 39999)
    expect(result.status, result.stdout + result.stderr).toBe(143)
    await assertUnchanged(f)
    expect(await readFile(f.eventLog, 'utf8')).not.toContain('new-build-id')
  }, 15_000)

  it('redeploys the same SHA into a unique release and never deletes the online original on rollback', async () => {
    const f = await setupDeployFixture()
    await withHealth(f, 'ok', async (port) => {
      const first = await runDeployScript(f, port)
      expect(first.status, first.stdout + first.stderr).toBe(0)
    })
    const initialLink = await readlink(join(f.work, 'current'))
    await writeFile(join(f.work, initialLink, 'immutable-sentinel'), 'keep me')
    await withHealth(f, 'fail', async (port) => {
      const second = await runDeployScript(f, port)
      expect(second.status, second.stdout + second.stderr).not.toBe(0)
      expect(second.stdout).toContain(`releases/${f.headSha}-`)
    })
    expect(await readlink(join(f.work, 'current'))).toBe(initialLink)
    expect(await readFile(join(f.work, initialLink, 'immutable-sentinel'), 'utf8')).toBe('keep me')
    expect((await readdir(join(f.work, 'releases'))).sort()).toEqual([OTHER_SHA, f.headSha].sort())
  }, 15_000)

  it.each([
    { DATABASE_URL: 'file:./data/yyh.db' }, { MEDIA_DIR: './data/media' },
    { DATABASE_URL: 'file:RELEASE/yyh.db' }, { MEDIA_DIR: 'CURRENT/media' },
  ])('rejects relative or release-contained shared state: %j', async (raw) => {
    const f = await setupDeployFixture()
    const env = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, value.replace('RELEASE', f.oldRelease).replace('CURRENT', join(f.work, 'current'))]))
    const result = await runDeployScript(f, 39999, env)
    expect(result.status, result.stdout + result.stderr).not.toBe(0)
    expect(result.stderr).toMatch(/relative|inside a release/)
    await assertUnchanged(f)
    await expect(readFile(f.eventLog)).rejects.toThrow()
  })
})


describe('workflow shared environment resolution', () => {
  it('fails closed without shared env and honors production/custom precedence without leaking values', async () => {
    const root = await makeTempDir('yyh-workflow-env-')
    const workflow = await readFile(join(REPO_ROOT, '.github/workflows/deploy.yml'), 'utf8')
    const start = workflow.indexOf("          const fs = require('node:fs')")
    const end = workflow.indexOf('          NODE_EOF', start)
    const code = workflow.slice(start, end).split('\n').map((line) => line.slice(10)).join('\n')
    const env: NodeJS.ProcessEnv = { ...process.env, APP_ROOT: root }
    delete env.ENV_FILE
    delete env.BASE_PATH
    delete env.SITE_URL
    expect(() => execFileSync(process.execPath, ['-'], { input: code, env, stdio: 'pipe' })).toThrow()
    await writeFile(join(root, '.env'), 'SITE_URL=https://private.example/yyh\nPAYLOAD_SECRET=never-print-this\n')
    expect(execFileSync(process.execPath, ['-'], { input: code, env, encoding: 'utf8' })).toBe('/yyh')
    await writeFile(join(root, '.env.production'), 'BASE_PATH=/production\n')
    expect(execFileSync(process.execPath, ['-'], { input: code, env, encoding: 'utf8' })).toBe('/production')
    const custom = join(root, 'custom.env')
    await writeFile(custom, 'BASE_PATH=/custom\n')
    expect(execFileSync(process.execPath, ['-'], { input: code, env: { ...env, ENV_FILE: custom }, encoding: 'utf8' })).toBe('/custom')
  })
})

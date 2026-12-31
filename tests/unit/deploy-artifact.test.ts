import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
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
  deployedShaFile?: string
  oldNextSymlinks?: Record<string, string>
  onPnpmInstallHook?: string
  serviceManager?: 'pm2' | 'systemd'
  failFirstRestart?: boolean
  interruptOnFirstMv?: boolean
}

async function setupDeployFixture(options: DeployFixtureOptions = {}) {
  const work = await makeTempDir('yyh-deploy-fixture-')
  const binDir = join(work, 'fake-bin')
  await mkdir(binDir, { recursive: true })
  await mkdir(join(work, 'scripts', 'lib'), { recursive: true })
  await mkdir(join(work, 'data', 'media'), { recursive: true })
  await writeFile(join(work, 'data', 'yyh.db'), 'fake-sqlite-db', 'utf8')
  if (options.deployedShaFile) {
    await writeFile(join(work, 'data', 'deployed-sha'), `${options.deployedShaFile}\n`, 'utf8')
  }

  const deployShPath = join(work, 'scripts', 'deploy.sh')
  await writeFile(deployShPath, await readFile(join(REPO_ROOT, 'scripts', 'deploy.sh'), 'utf8'), 'utf8')
  await chmod(deployShPath, 0o755)
  await writeFile(
    join(work, 'scripts', 'deploy-artifact.ts'),
    await readFile(join(REPO_ROOT, 'scripts', 'deploy-artifact.ts'), 'utf8'),
    'utf8',
  )
  await writeFile(
    join(work, 'scripts', 'lib', 'deploy-artifact.ts'),
    await readFile(join(REPO_ROOT, 'scripts', 'lib', 'deploy-artifact.ts'), 'utf8'),
    'utf8',
  )
  await writeFile(join(work, 'package.json'), JSON.stringify({ name: 'yyh-test', type: 'module' }), 'utf8')

  execFileSync('git', ['init', '-q'], { cwd: work })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: work })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: work })
  execFileSync('git', ['add', 'package.json'], { cwd: work })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: work })
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' }).trim()

  const artifactWork = await makeTempDir('yyh-deploy-artifact-src-')
  const newNextDir = await createFakeBuiltNextDir(artifactWork, { basePath: '/yyh', buildId: 'new-build-id' })
  const tarPath = join(artifactWork, 'new.tar.gz')
  const manifestPath = join(artifactWork, 'new.manifest.json')
  const manifest = await packArtifact({
    nextDir: newNextDir,
    outputTar: tarPath,
    outputManifest: manifestPath,
    gitSha: headSha,
    basePath: '/yyh',
    nodeVersion: '24.22.3',
    pnpmVersion: '10.31.0',
  })
  expect(await computeFileSha256(tarPath)).toBe(manifest.tarSha256)

  const sharpPkgDir = join(work, 'node_modules', '.pnpm', 'sharp@0.34.5', 'node_modules', 'sharp')
  const libsqlPkgDir = join(work, 'node_modules', '.pnpm', '@libsql+client@0.14.0', 'node_modules', '@libsql', 'client')
  await mkdir(sharpPkgDir, { recursive: true })
  await mkdir(libsqlPkgDir, { recursive: true })
  await writeFile(join(sharpPkgDir, 'index.js'), 'module.exports = {}\n', 'utf8')
  await writeFile(join(libsqlPkgDir, 'index.js'), 'module.exports = {}\n', 'utf8')

  await mkdir(join(work, '.next', 'node_modules'), { recursive: true })
  await writeFile(join(work, '.next', 'BUILD_ID'), 'old-build-id\n', 'utf8')
  if (options.oldNextSymlinks) {
    for (const [relLink, target] of Object.entries(options.oldNextSymlinks)) {
      const fullLink = join(work, '.next', relLink)
      await mkdir(resolve(fullLink, '..'), { recursive: true })
      await symlink(target, fullLink)
    }
  } else {
    await symlink(
      '../../node_modules/.pnpm/sharp@0.34.5/node_modules/sharp',
      join(work, '.next', 'node_modules', 'sharp-old'),
    )
  }

  const eventLog = join(work, 'events.log')
  const restartCounter = join(work, 'restart.count')
  const realNode = process.execPath

  const fakePnpm = `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "exec" && "\${2:-}" == "node" ]]; then
  shift 2
  exec "${realNode}" "$@"
elif [[ "\${1:-}" == "install" ]]; then
  echo "pnpm:install" >> "${eventLog}"
  ${options.onPnpmInstallHook ?? ''}
  exit 0
elif [[ "\${1:-}" == "archive:backup" && "\${2:-}" == "create" ]]; then
  mkdir -p "$3"
  echo "pnpm:backup:$3" >> "${eventLog}"
  exit 0
elif [[ "\${1:-}" == "payload" && "\${2:-}" == "migrate" ]]; then
  echo "pnpm:migrate" >> "${eventLog}"
  exit 0
fi
echo "unexpected pnpm args: $*" >&2
exit 1
`
  await writeFile(join(binDir, 'pnpm'), fakePnpm, 'utf8')
  await chmod(join(binDir, 'pnpm'), 0o755)

  const failFirstFlag = options.failFirstRestart ? '1' : '0'

  const fakePm2 = `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "describe" ]]; then
  exit 0
elif [[ "\${1:-}" == "reload" ]]; then
  count=0
  [[ -f "${restartCounter}" ]] && count="$(cat "${restartCounter}")"
  count=$((count + 1))
  printf '%s' "$count" > "${restartCounter}"
  bid="$(cat "${work}/.next/BUILD_ID" 2>/dev/null | tr -d '\\n' || echo missing)"
  if [[ "${failFirstFlag}" == "1" && "$count" -eq 1 ]]; then
    echo "pm2:reload:build_id=\${bid}:fail" >> "${eventLog}"
    exit 1
  fi
  echo "pm2:reload:build_id=\${bid}" >> "${eventLog}"
  exit 0
fi
exit 0
`
  await writeFile(join(binDir, 'pm2'), fakePm2, 'utf8')
  await chmod(join(binDir, 'pm2'), 0o755)

  const fakeSudo = `#!/usr/bin/env bash
set -euo pipefail
exec "$@"
`
  await writeFile(join(binDir, 'sudo'), fakeSudo, 'utf8')
  await chmod(join(binDir, 'sudo'), 0o755)

  const fakeSystemctl = `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "cat" ]]; then
  exit 0
elif [[ "\${1:-}" == "restart" ]]; then
  count=0
  [[ -f "${restartCounter}" ]] && count="$(cat "${restartCounter}")"
  count=$((count + 1))
  printf '%s' "$count" > "${restartCounter}"
  bid="$(cat "${work}/.next/BUILD_ID" 2>/dev/null | tr -d '\\n' || echo missing)"
  if [[ "${failFirstFlag}" == "1" && "$count" -eq 1 ]]; then
    echo "systemd:restart:build_id=\${bid}:fail" >> "${eventLog}"
    exit 1
  fi
  echo "systemd:restart:build_id=\${bid}" >> "${eventLog}"
  exit 0
fi
exit 0
`
  await writeFile(join(binDir, 'systemctl'), fakeSystemctl, 'utf8')
  await chmod(join(binDir, 'systemctl'), 0o755)

  if (options.interruptOnFirstMv) {
    const realMv = execFileSync('which', ['mv'], { encoding: 'utf8' }).trim()
    const fakeMv = `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "${work}/.next" && "\${2:-}" == "${work}/.next.prev" ]]; then
  "${realMv}" "$@"
  echo "mv:first_done:sending_sigterm" >> "${eventLog}"
  kill -TERM "$PPID"
  sleep 2
  exit 0
fi
exec "${realMv}" "$@"
`
    await writeFile(join(binDir, 'mv'), fakeMv, 'utf8')
    await chmod(join(binDir, 'mv'), 0o755)
  }

  return {
    work,
    binDir,
    deployShPath,
    tarPath,
    manifestPath,
    manifest,
    eventLog,
    headSha,
    serviceManager: options.serviceManager ?? 'pm2',
  }
}

async function runDeployScript(
  fixture: Awaited<ReturnType<typeof setupDeployFixture>>,
  port: number,
  extraEnv: Record<string, string> = {},
): Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(
      'bash',
      [
        fixture.deployShPath,
        '--artifact',
        fixture.tarPath,
        '--artifact-manifest',
        fixture.manifestPath,
        '--artifact-sha256',
        fixture.manifest.tarSha256,
      ],
      {
        cwd: fixture.work,
        env: {
          ...process.env,
          PATH: `${fixture.binDir}:${process.env.PATH ?? ''}`,
          APP_ENV: 'production',
          CONTENT_SOURCE: 'payload',
          DATABASE_URL: 'file:./data/yyh.db',
          MEDIA_DIR: './data/media',
          SITE_URL: `http://127.0.0.1:${port}/yyh`,
          PAYLOAD_SECRET: 'test-payload-secret-0123456789abcdef',
          PREVIEW_SECRET: 'test-preview-secret-fedcba9876543210',
          SERVICE_MANAGER: fixture.serviceManager,
          SERVICE_NAME: 'yyh',
          HEALTH_URL: `http://127.0.0.1:${port}/yyh/api/health`,
          HEALTH_TIMEOUT_SECONDS: '2',
          HEALTH_ROLLBACK_TIMEOUT_SECONDS: '2',
          ...extraEnv,
        },
      },
    )
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    child.on('error', rejectRun)
    child.on('close', (code, signal) => resolveRun({ status: code, signal, stdout, stderr }))
  })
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

describe('Scenario 5 & Delta Hardening: deploy.sh rollback, symlink check, and swap signal trap', () => {
  it('restores .next.prev on health failure, runs short rollback probe, prints honest DB migration warning, cleans staging, and exits non-zero', async () => {
    const fixture = await setupDeployFixture({ serviceManager: 'pm2' })
    const server = createServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ status: 'error', database: 'unavailable' }))
    })
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
    const { port } = server.address() as AddressInfo

    try {
      const result = await runDeployScript(fixture, port)
      const combinedOutput = `${result.stdout}\n${result.stderr}`
      expect(result.status, combinedOutput).not.toBe(0)

      expect((await readFile(join(fixture.work, '.next', 'BUILD_ID'), 'utf8')).trim()).toBe('old-build-id')
      await expect(readFile(join(fixture.work, '.next.staging', 'BUILD_ID'), 'utf8')).rejects.toThrow()

      expect(combinedOutput).toContain('rollback health probe failed')
      expect(combinedOutput).toMatch(/database migrations \(payload migrate\) were NOT automatically rolled back/i)
      expect(combinedOutput).toContain('pre-deploy-')

      const events = (await readFile(fixture.eventLog, 'utf8')).trim().split('\n')
      expect(events[0]).toBe('pnpm:install')
      expect(events[1]).toMatch(/^pnpm:backup:.*pre-deploy-/)
      expect(events[2]).toBe('pnpm:migrate')
      expect(events[3]).toBe('pm2:reload:build_id=new-build-id')
      expect(events[4]).toBe('pm2:reload:build_id=old-build-id')
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    }
  }, 15_000)

  it.each(['pm2', 'systemd'] as const)(
    'Delta Fix 1 (%s): rolls back .next, triggers second restart, probes health, and warns on DB migration when initial restart_service fails',
    async (serviceManager) => {
      const fixture = await setupDeployFixture({ serviceManager, failFirstRestart: true })
      const server = createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ status: 'ok', database: 'ok' }))
      })
      await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
      const { port } = server.address() as AddressInfo

      try {
        const result = await runDeployScript(fixture, port)
        const combinedOutput = `${result.stdout}\n${result.stderr}`
        expect(result.status, combinedOutput).not.toBe(0)

        expect((await readFile(join(fixture.work, '.next', 'BUILD_ID'), 'utf8')).trim()).toBe('old-build-id')
        await expect(readFile(join(fixture.work, '.next.staging', 'BUILD_ID'), 'utf8')).rejects.toThrow()

        expect(combinedOutput).toContain('Initial service restart failed')
        expect(combinedOutput).toContain('Rollback health probe passed')
        expect(combinedOutput).toMatch(/database migrations \(payload migrate\) were NOT automatically rolled back/i)
        expect(combinedOutput).toContain('pre-deploy-')

        const events = (await readFile(fixture.eventLog, 'utf8')).trim().split('\n')
        const prefix = serviceManager === 'pm2' ? 'pm2:reload' : 'systemd:restart'
        expect(events[3]).toBe(`${prefix}:build_id=new-build-id:fail`)
        expect(events[4]).toBe(`${prefix}:build_id=old-build-id`)
      } finally {
        server.closeAllConnections()
        await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
      }
    },
    15_000,
  )

  it('Delta Fix 2a: reports broken/dangling symlinks in restored .next.prev with manual git checkout + pnpm install guidance instead of claiming healthy', async () => {
    const fixture = await setupDeployFixture({
      deployedShaFile: OTHER_SHA,
      oldNextSymlinks: {
        'node_modules/old-dep-link': '../../node_modules/.pnpm/old-dep@1.0.0/node_modules/old-dep',
      },
      // Simulate pnpm install pruning old-dep@1.0.0 after a lockfile upgrade
      onPnpmInstallHook: 'rm -rf "$PWD/node_modules/.pnpm/old-dep@1.0.0"',
    })
    // Pre-create old-dep before install runs so only install breaks it
    const oldDepDir = join(fixture.work, 'node_modules', '.pnpm', 'old-dep@1.0.0', 'node_modules', 'old-dep')
    await mkdir(oldDepDir, { recursive: true })
    await writeFile(join(oldDepDir, 'index.js'), 'module.exports = {}\n', 'utf8')

    const server = createServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ status: 'error' }))
    })
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
    const { port } = server.address() as AddressInfo

    try {
      const result = await runDeployScript(fixture, port)
      const combinedOutput = `${result.stdout}\n${result.stderr}`
      expect(result.status, combinedOutput).not.toBe(0)

      expect((await readFile(join(fixture.work, '.next', 'BUILD_ID'), 'utf8')).trim()).toBe('old-build-id')
      expect(combinedOutput).toContain('broken/dangling symlinks')
      expect(combinedOutput).toContain('Previous service health is NOT restored')
      expect(combinedOutput).toContain(`git checkout ${OTHER_SHA} && pnpm install --frozen-lockfile`)
      expect(combinedOutput).not.toContain('Rollback health probe passed')
      expect(combinedOutput).toMatch(/database migrations \(payload migrate\) were NOT automatically rolled back/i)
      expect(combinedOutput).toContain('pre-deploy-')

      // Must NOT blindly restart with dangling symlinks
      const events = (await readFile(fixture.eventLog, 'utf8')).trim().split('\n')
      expect(events.filter((e) => e.startsWith('pm2:reload:'))).toEqual(['pm2:reload:build_id=new-build-id'])
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    }
  }, 15_000)

  it('Delta Fix 2b: runs short rollback health probe and honestly reports healthy recovery when symlinks are intact and rollback restart succeeds', async () => {
    const fixture = await setupDeployFixture({ serviceManager: 'pm2' })
    const server = createServer((_req, res) => {
      // Simulate unhealthy new bundle (503) and healthy old bundle (200) once restored
      readFile(join(fixture.work, '.next', 'BUILD_ID'), 'utf8')
        .then((raw) => {
          if (raw.trim() === 'old-build-id') {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ status: 'ok', database: 'ok' }))
          } else {
            res.writeHead(503, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ status: 'error' }))
          }
        })
        .catch(() => {
          res.writeHead(500)
          res.end()
        })
    })
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
    const { port } = server.address() as AddressInfo

    try {
      const result = await runDeployScript(fixture, port, { HEALTH_ROLLBACK_TIMEOUT_SECONDS: '3' })
      const combinedOutput = `${result.stdout}\n${result.stderr}`
      expect(result.status, combinedOutput).not.toBe(0)

      expect((await readFile(join(fixture.work, '.next', 'BUILD_ID'), 'utf8')).trim()).toBe('old-build-id')
      expect(combinedOutput).toContain('Running short rollback health probe (3s)')
      expect(combinedOutput).toContain('Rollback health probe passed: previous .next bundle is serving healthy responses')
      expect(combinedOutput).toMatch(/database migrations \(payload migrate\) were NOT automatically rolled back/i)
      expect(combinedOutput).toContain('pre-deploy-')

      const events = (await readFile(fixture.eventLog, 'utf8')).trim().split('\n')
      expect(events[3]).toBe('pm2:reload:build_id=new-build-id')
      expect(events[4]).toBe('pm2:reload:build_id=old-build-id')
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
    }
  }, 15_000)

  it('Delta Fix 3: restores .next.prev back to .next and cleans .next.staging when SIGTERM arrives during SWAP_IN_PROGRESS', async () => {
    const fixture = await setupDeployFixture({ serviceManager: 'pm2', interruptOnFirstMv: true })

    const result = await runDeployScript(fixture, 39999)
    const combinedOutput = `${result.stdout}\n${result.stderr}`

    expect(result.status, combinedOutput).toBe(143)
    expect((await readFile(join(fixture.work, '.next', 'BUILD_ID'), 'utf8')).trim()).toBe('old-build-id')
    await expect(readFile(join(fixture.work, '.next.staging', 'BUILD_ID'), 'utf8')).rejects.toThrow()
    expect(combinedOutput).toContain('Interrupted during .next swap; restoring .next.prev back to .next')

    const events = (await readFile(fixture.eventLog, 'utf8')).trim().split('\n')
    expect(events).toContain('mv:first_done:sending_sigterm')
    // Must not have proceeded to restart_service after SIGTERM
    expect(events.filter((e) => e.startsWith('pm2:reload:'))).toEqual([])
  }, 15_000)
})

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

    // Cache file containing forbidden dummy secret was excluded from tarball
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

    // Tamper tarball bytes after manifest creation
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

    // 3a: manifest claims /yyh while host expects root ""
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

    // 3b: manifest forged to claim "" while tarball routes-manifest.json still has "/yyh"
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

describe('Scenario 5: deploy.sh atomic rollback on health check failure', () => {
  it('restores .next.prev, restarts service, prints honest DB migration warning, cleans staging, and exits non-zero', async () => {
    const work = await makeTempDir('yyh-deploy-rollback-')
    const binDir = join(work, 'fake-bin')
    await mkdir(binDir, { recursive: true })
    await mkdir(join(work, 'scripts', 'lib'), { recursive: true })
    await mkdir(join(work, 'data', 'media'), { recursive: true })
    await writeFile(join(work, 'data', 'yyh.db'), 'fake-sqlite-db', 'utf8')

    // Copy real deploy.sh and deploy-artifact scripts into isolated repo
    const deployShContent = await readFile(join(REPO_ROOT, 'scripts', 'deploy.sh'), 'utf8')
    const deployShPath = join(work, 'scripts', 'deploy.sh')
    await writeFile(deployShPath, deployShContent, 'utf8')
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

    // Initialize git repo so git rev-parse HEAD returns a real 40-char SHA
    execFileSync('git', ['init', '-q'], { cwd: work })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: work })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: work })
    execFileSync('git', ['add', 'package.json'], { cwd: work })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: work })
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: work, encoding: 'utf8' }).trim()

    // Build a valid prebuilt artifact with NEW build id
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

    // Create matching node_modules targets in work and an EXISTING .next with OLD build id
    const sharpPkgDir = join(work, 'node_modules', '.pnpm', 'sharp@0.34.5', 'node_modules', 'sharp')
    const libsqlPkgDir = join(work, 'node_modules', '.pnpm', '@libsql+client@0.14.0', 'node_modules', '@libsql', 'client')
    await mkdir(sharpPkgDir, { recursive: true })
    await mkdir(libsqlPkgDir, { recursive: true })
    await writeFile(join(sharpPkgDir, 'index.js'), 'module.exports = {}\n', 'utf8')
    await writeFile(join(libsqlPkgDir, 'index.js'), 'module.exports = {}\n', 'utf8')
    await mkdir(join(work, '.next'), { recursive: true })
    await writeFile(join(work, '.next', 'BUILD_ID'), 'old-build-id\n', 'utf8')

    // Event log to assert strict stage order
    const eventLog = join(work, 'events.log')

    // Stub pnpm: executes real Node 24 for `pnpm exec node ...`, logs & stubs install/backup/migrate
    const realNode = process.execPath
    const fakePnpm = `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "exec" && "\${2:-}" == "node" ]]; then
  shift 2
  exec "${realNode}" "$@"
elif [[ "\${1:-}" == "install" ]]; then
  echo "pnpm:install" >> "${eventLog}"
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

    // Stub pm2: logs every reload together with the active .next/BUILD_ID
    const fakePm2 = `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "describe" ]]; then
  exit 0
elif [[ "\${1:-}" == "reload" ]]; then
  bid="$(cat "${work}/.next/BUILD_ID" 2>/dev/null | tr -d '\\n' || echo missing)"
  echo "pm2:reload:build_id=\${bid}" >> "${eventLog}"
  exit 0
fi
exit 0
`
    await writeFile(join(binDir, 'pm2'), fakePm2, 'utf8')
    await chmod(join(binDir, 'pm2'), 0o755)

    // Start local HTTP server always returning 503 to simulate failed health gate
    const server = createServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ status: 'error', database: 'unavailable' }))
    })
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
    const { port } = server.address() as AddressInfo

    try {
      const result = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolveRun, rejectRun) => {
        const child = spawn(
          'bash',
          [
            deployShPath,
            '--artifact',
            tarPath,
            '--artifact-manifest',
            manifestPath,
            '--artifact-sha256',
            manifest.tarSha256,
          ],
          {
            cwd: work,
            env: {
              ...process.env,
              PATH: `${binDir}:${process.env.PATH ?? ''}`,
              APP_ENV: 'production',
              CONTENT_SOURCE: 'payload',
              DATABASE_URL: 'file:./data/yyh.db',
              MEDIA_DIR: './data/media',
              SITE_URL: `http://127.0.0.1:${port}/yyh`,
              PAYLOAD_SECRET: 'test-payload-secret-0123456789abcdef',
              PREVIEW_SECRET: 'test-preview-secret-fedcba9876543210',
              SERVICE_MANAGER: 'pm2',
              SERVICE_NAME: 'yyh',
              HEALTH_URL: `http://127.0.0.1:${port}/yyh/api/health`,
              HEALTH_TIMEOUT_SECONDS: '2',
            },
          },
        )
        let stdout = ''
        let stderr = ''
        child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8') })
        child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
        child.on('error', rejectRun)
        child.on('close', (code) => resolveRun({ status: code, stdout, stderr }))
      })

      const combinedOutput = `${result.stdout}\n${result.stderr}`
      expect(result.status, combinedOutput).not.toBe(0)

      // .next was restored from .next.prev back to old-build-id
      expect((await readFile(join(work, '.next', 'BUILD_ID'), 'utf8')).trim()).toBe('old-build-id')

      // .next.staging was cleaned up
      await expect(readFile(join(work, '.next.staging', 'BUILD_ID'), 'utf8')).rejects.toThrow()

      // Honest warning stating DB migrations were NOT automatically rolled back + snapshot path
      expect(combinedOutput).toContain('database migrations (payload migrate) were NOT automatically rolled back')
      expect(combinedOutput).toContain('pre-deploy-')

      // Strict stage order: install -> backup -> migrate -> pm2 reload(new) -> pm2 reload(old)
      const events = (await readFile(eventLog, 'utf8')).trim().split('\n')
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
})

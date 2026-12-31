import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import {
  packArtifact,
  scanDirectoryForLeaks,
  verifyArtifact,
} from '../../scripts/lib/deploy-artifact'

const REPO_ROOT = resolve(process.cwd())
const tempDirs: string[] = []

async function findFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePort(port))
    })
  })
}

async function prepareIsolatedAppDir(destDir: string): Promise<void> {
  await mkdir(join(destDir, 'data', 'media'), { recursive: true })
  for (const rel of [
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'patches',
    'next.config.ts',
    'tsconfig.json',
    'tsconfig.build.json',
    'src',
  ]) {
    await cp(join(REPO_ROOT, rel), join(destDir, rel), { recursive: true })
  }
  execFileSync('pnpm', ['install', '--frozen-lockfile', '--offline'], {
    cwd: destDir,
    stdio: 'pipe',
  })
}

afterAll(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

it(
  'Scenario 6: boots CI-packed .next tarball in a different directory without running next build and serves /yyh routes with HTTP 200',
  async () => {
    const buildDir = await mkdtemp(join(tmpdir(), 'yyh-ci-build-'))
    const runDir = await mkdtemp(join(tmpdir(), 'yyh-prod-run-'))
    const scratchDir = await mkdtemp(join(tmpdir(), 'yyh-artifact-out-'))
    tempDirs.push(buildDir, runDir, scratchDir)

    await prepareIsolatedAppDir(buildDir)
    await prepareIsolatedAppDir(runDir)

    const gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()

    // 1. Build in buildDir using CI-style frozen env (with dummy secrets & BASE_PATH=/yyh)
    const buildEnv = { ...process.env }
    delete buildEnv.PUBLIC_LOCALES
    Object.assign(buildEnv, {
      NODE_ENV: 'production',
      APP_ENV: 'production',
      CONTENT_SOURCE: 'payload',
      DATABASE_URL: 'file:./data/ci-build.db',
      MEDIA_DIR: './data/media',
      SITE_URL: 'https://ci.example.com',
      BASE_PATH: '/yyh',
      PAYLOAD_SECRET: 'ci-dummy-payload-secret-0123456789abcdef',
      PREVIEW_SECRET: 'ci-dummy-preview-secret-0123456789abcdef',
      NEXT_SKIP_TYPECHECK: '1',
      NEXT_TELEMETRY_DISABLED: '1',
    })

    execFileSync(join(buildDir, 'node_modules', '.bin', 'next'), ['build'], {
      cwd: buildDir,
      env: buildEnv,
      stdio: 'pipe',
    })

    // 2. Pack artifact (excluding .next/cache, preserving symlinks) & write manifest
    const tarPath = join(scratchDir, 'yyh-next.tar.gz')
    const manifestPath = join(scratchDir, 'yyh-next.manifest.json')
    const manifest = await packArtifact({
      nextDir: join(buildDir, '.next'),
      outputTar: tarPath,
      outputManifest: manifestPath,
      gitSha,
      basePath: '/yyh',
      nodeVersion: process.versions.node,
      pnpmVersion: '10.31.0',
    })

    // 3. Zero-leak CI self-check on unpacked tarball
    const scanDir = join(scratchDir, 'scan')
    await mkdir(scanDir, { recursive: true })
    execFileSync('tar', ['-xzf', tarPath, '-C', scanDir])
    expect(await scanDirectoryForLeaks(scanDir)).toEqual([])

    // 4. Verify & stage into a completely different directory (runDir) without running next build
    const stagingDir = join(runDir, '.next.staging')
    await verifyArtifact({
      tarPath,
      manifestPath,
      expectedSha256: manifest.tarSha256,
      expectedGitSha: gitSha,
      expectedBasePath: '/yyh',
      stagingDir,
      rootDir: runDir,
    })

    // Swap into runDir/.next
    execFileSync('mv', [stagingDir, join(runDir, '.next')])

    // 5. Run payload migrate + start `next start` in runDir with totally different runtime secrets & DB
    const port = await findFreePort()
    const runtimeEnv = { ...process.env }
    delete runtimeEnv.PUBLIC_LOCALES
    Object.assign(runtimeEnv, {
      NODE_ENV: 'production',
      APP_ENV: 'production',
      CONTENT_SOURCE: 'payload',
      DATABASE_URL: 'file:./data/runtime.db',
      MEDIA_DIR: './data/media',
      SITE_URL: `http://127.0.0.1:${port}/yyh`,
      BASE_PATH: '/yyh',
      PAYLOAD_SECRET: 'runtime-only-payload-secret-9876543210abcd',
      PREVIEW_SECRET: 'runtime-only-preview-secret-fedcba01234567',
      NEXT_TELEMETRY_DISABLED: '1',
    })

    execFileSync(join(runDir, 'node_modules', '.bin', 'payload'), ['migrate'], {
      cwd: runDir,
      env: runtimeEnv,
      stdio: 'pipe',
    })

    const child = spawn(
      join(runDir, 'node_modules', '.bin', 'next'),
      ['start', '--hostname', '127.0.0.1', '--port', String(port)],
      {
        cwd: runDir,
        env: runtimeEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )

    let serverLogs = ''
    child.stdout?.on('data', (chunk: Buffer) => { serverLogs += chunk.toString('utf8') })
    child.stderr?.on('data', (chunk: Buffer) => { serverLogs += chunk.toString('utf8') })

    try {
      let healthBody: { status?: string; database?: string } | null = null
      let healthStatus = 0
      for (let attempt = 0; attempt < 40; attempt += 1) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/yyh/api/health`)
          healthStatus = res.status
          if (res.status === 200) {
            healthBody = (await res.json()) as { status?: string; database?: string }
            break
          }
        } catch {
          // warming up
        }
        await new Promise((r) => setTimeout(r, 250))
      }

      expect(healthStatus, `Server logs:\n${serverLogs}`).toBe(200)
      expect(healthBody).toEqual({ status: 'ok', database: 'ok' })

      const homeRes = await fetch(`http://127.0.0.1:${port}/yyh/en`)
      expect(homeRes.status, `Server logs:\n${serverLogs}`).toBe(200)

      const adminRes = await fetch(`http://127.0.0.1:${port}/yyh/admin`)
      expect(adminRes.status, `Server logs:\n${serverLogs}`).toBe(200)
    } finally {
      child.kill('SIGTERM')
      await new Promise<void>((resolveExit) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL')
          resolveExit()
        }, 5000)
        child.once('exit', () => {
          clearTimeout(timer)
          resolveExit()
        })
      })
    }
  },
  180_000,
)

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'

export const BASE_PATH_REGEX = /^(?:|(\/[A-Za-z0-9._-]+)+)$/
export const GIT_SHA_REGEX = /^[0-9a-f]{40}$/
export const SHA256_REGEX = /^[0-9a-f]{64}$/

export const FORBIDDEN_LEAK_PATTERNS = [
  'ci-dummy-payload-secret',
  'ci-dummy-preview-secret',
  'ci.example.com',
  'ci-build.db',
] as const

export interface ArtifactManifest {
  schemaVersion: 1
  gitSha: string
  basePath: string
  nodeVersion: string
  pnpmVersion: string
  tarSha256: string
}

export interface LeakMatch {
  file: string
  pattern: string
}

export interface PackArtifactOptions {
  nextDir: string
  outputTar: string
  outputManifest: string
  gitSha: string
  basePath: string
  nodeVersion: string
  pnpmVersion: string
}

export interface VerifyArtifactOptions {
  tarPath: string
  manifestPath: string
  expectedSha256: string
  expectedGitSha: string
  expectedBasePath: string
  stagingDir: string
  rootDir: string
}

export function validateBasePath(value: string): string {
  if (typeof value !== 'string' || !BASE_PATH_REGEX.test(value)) {
    throw new Error(`Invalid BASE_PATH "${value}": must be empty or slash-prefixed segments matching [A-Za-z0-9._-]+`)
  }
  if (value !== '') {
    const segments = value.slice(1).split('/')
    if (segments.some((segment) => segment === '.' || segment === '..')) {
      throw new Error(`Invalid BASE_PATH "${value}": path traversal segments are forbidden`)
    }
  }
  return value
}

export function normalizeGitSha(value: string, label = 'gitSha'): string {
  const normalized = value.trim().toLowerCase()
  if (!GIT_SHA_REGEX.test(normalized)) {
    throw new Error(`Invalid ${label}: expected 40-character hex SHA, got "${value}"`)
  }
  return normalized
}

export function normalizeSha256(value: string, label = 'sha256'): string {
  const normalized = value.trim().toLowerCase()
  if (!SHA256_REGEX.test(normalized)) {
    throw new Error(`Invalid ${label}: expected 64-character hex SHA-256, got "${value}"`)
  }
  return normalized
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', rejectHash)
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

export function parseArtifactManifest(raw: string): ArtifactManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`Invalid artifact manifest JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Artifact manifest must be a JSON object')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.schemaVersion !== 1) {
    throw new Error(`Unsupported artifact manifest schemaVersion: ${String(obj.schemaVersion)}`)
  }
  if (typeof obj.gitSha !== 'string') throw new Error('Artifact manifest missing gitSha')
  if (typeof obj.basePath !== 'string') throw new Error('Artifact manifest missing basePath')
  if (typeof obj.nodeVersion !== 'string' || !obj.nodeVersion.trim()) {
    throw new Error('Artifact manifest missing nodeVersion')
  }
  if (typeof obj.pnpmVersion !== 'string' || !obj.pnpmVersion.trim()) {
    throw new Error('Artifact manifest missing pnpmVersion')
  }
  if (typeof obj.tarSha256 !== 'string') throw new Error('Artifact manifest missing tarSha256')

  return {
    schemaVersion: 1,
    gitSha: normalizeGitSha(obj.gitSha, 'manifest.gitSha'),
    basePath: validateBasePath(obj.basePath),
    nodeVersion: obj.nodeVersion.trim(),
    pnpmVersion: obj.pnpmVersion.trim(),
    tarSha256: normalizeSha256(obj.tarSha256, 'manifest.tarSha256'),
  }
}

export async function readRoutesManifestBasePath(nextDir: string): Promise<string> {
  const routesPath = join(nextDir, 'routes-manifest.json')
  let raw: string
  try {
    raw = await readFile(routesPath, 'utf8')
  } catch {
    throw new Error(`Missing routes-manifest.json in ${nextDir}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`Invalid routes-manifest.json: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('routes-manifest.json must be a JSON object')
  }
  const basePath = (parsed as Record<string, unknown>).basePath
  if (basePath === undefined || basePath === null) return ''
  if (typeof basePath !== 'string') {
    throw new Error(`routes-manifest.json has non-string basePath: ${typeof basePath}`)
  }
  return basePath
}

export async function assertBuildIdPresent(nextDir: string): Promise<string> {
  const buildIdPath = join(nextDir, 'BUILD_ID')
  let raw: string
  try {
    raw = await readFile(buildIdPath, 'utf8')
  } catch {
    throw new Error(`Missing BUILD_ID in ${nextDir}`)
  }
  const buildId = raw.trim()
  if (!buildId) {
    throw new Error(`Empty BUILD_ID in ${nextDir}`)
  }
  return buildId
}

export async function packArtifact(options: PackArtifactOptions): Promise<ArtifactManifest> {
  const gitSha = normalizeGitSha(options.gitSha)
  const basePath = validateBasePath(options.basePath)
  const nodeVersion = options.nodeVersion.trim()
  const pnpmVersion = options.pnpmVersion.trim()
  if (!nodeVersion) throw new Error('nodeVersion is required')
  if (!pnpmVersion) throw new Error('pnpmVersion is required')

  await assertBuildIdPresent(options.nextDir)
  const builtBasePath = await readRoutesManifestBasePath(options.nextDir)
  if (builtBasePath !== basePath) {
    throw new Error(`routes-manifest.json basePath "${builtBasePath}" does not match expected "${basePath}"`)
  }

  const topEntries = (await readdir(options.nextDir))
    .filter((name) => name !== 'cache')
    .sort()
  if (topEntries.length === 0) {
    throw new Error(`No runtime files found in ${options.nextDir}`)
  }

  execFileSync('tar', ['-czf', options.outputTar, '-C', options.nextDir, ...topEntries], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const tarSha256 = await computeFileSha256(options.outputTar)
  const manifest: ArtifactManifest = {
    schemaVersion: 1,
    gitSha,
    basePath,
    nodeVersion,
    pnpmVersion,
    tarSha256,
  }
  await writeFile(options.outputManifest, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return manifest
}

export async function scanDirectoryForLeaks(
  dirPath: string,
  patterns: readonly string[] = FORBIDDEN_LEAK_PATTERNS,
): Promise<LeakMatch[]> {
  const patternBuffers = patterns.map((pattern) => ({
    pattern,
    buffer: Buffer.from(pattern, 'utf8'),
  }))
  const matches: LeakMatch[] = []

  async function walk(currentDir: string): Promise<void> {
    const entries = await readdir(currentDir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        await walk(fullPath)
      } else if (entry.isFile()) {
        const content = await readFile(fullPath)
        for (const { pattern, buffer } of patternBuffers) {
          if (content.includes(buffer)) {
            matches.push({ file: relative(dirPath, fullPath), pattern })
          }
        }
      }
    }
  }

  await walk(dirPath)
  return matches
}

export function assertSafeTarArchive(tarPath: string): void {
  const listing = execFileSync('tar', ['-tzf', tarPath], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  for (const rawLine of listing.split('\n')) {
    const entry = rawLine.trim()
    if (!entry) continue
    if (entry.startsWith('/') || /^[A-Za-z]:[\\/]/.test(entry)) {
      throw new Error(`Tar archive contains absolute path entry: ${entry}`)
    }
    const segments = entry.split(/[\\/]/)
    if (segments.includes('..')) {
      throw new Error(`Tar archive contains path traversal entry: ${entry}`)
    }
  }
}

function isStrictlyInside(parentRealPath: string, targetRealPath: string): boolean {
  const rel = relative(parentRealPath, targetRealPath)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export async function verifyStagingSymlinks(stagingDir: string, rootDir: string): Promise<void> {
  const nodeModulesPath = join(rootDir, 'node_modules')
  let allowedNodeModules: string
  try {
    allowedNodeModules = await realpath(nodeModulesPath)
  } catch {
    throw new Error(
      `Missing ${nodeModulesPath}: pnpm install --frozen-lockfile must finish before verifying artifact symlinks`,
    )
  }
  const realStagingDir = await realpath(stagingDir)
  const stagingNodeModules = resolve(stagingDir, 'node_modules')

  async function walk(currentDir: string, insideNodeModules: boolean): Promise<void> {
    const entries = await readdir(currentDir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name)
      const inNodeModules = insideNodeModules || resolve(fullPath) === stagingNodeModules

      if (entry.isSymbolicLink()) {
        const rawTarget = await readlink(fullPath)
        if (isAbsolute(rawTarget) || rawTarget.startsWith('/')) {
          throw new Error(`Absolute symlink is forbidden in artifact: ${relative(stagingDir, fullPath)} -> ${rawTarget}`)
        }
        let resolvedTarget: string
        try {
          resolvedTarget = await realpath(fullPath)
        } catch {
          throw new Error(`Dangling symlink in artifact: ${relative(stagingDir, fullPath)} -> ${rawTarget}`)
        }

        if (insideNodeModules) {
          if (!isStrictlyInside(allowedNodeModules, resolvedTarget)) {
            throw new Error(
              `Symlink in .next.staging/node_modules escapes node_modules: ${relative(stagingDir, fullPath)} -> ${rawTarget}`,
            )
          }
        } else if (!isStrictlyInside(realStagingDir, resolvedTarget) && !isStrictlyInside(allowedNodeModules, resolvedTarget)) {
          throw new Error(
            `Symlink in artifact escapes allowed directories: ${relative(stagingDir, fullPath)} -> ${rawTarget}`,
          )
        }
      } else if (entry.isDirectory()) {
        await walk(fullPath, inNodeModules)
      }
    }
  }

  await walk(stagingDir, false)
}

export async function verifyArtifact(options: VerifyArtifactOptions): Promise<{
  manifest: ArtifactManifest
  buildId: string
}> {
  const expectedSha256 = normalizeSha256(options.expectedSha256, 'expectedSha256')
  const expectedGitSha = normalizeGitSha(options.expectedGitSha, 'expectedGitSha')
  const expectedBasePath = validateBasePath(options.expectedBasePath)

  const manifestRaw = await readFile(options.manifestPath, 'utf8')
  const manifest = parseArtifactManifest(manifestRaw)

  // Check 1: tarSha256 must match actual tarball, CLI --artifact-sha256, and manifest.tarSha256
  const actualTarSha256 = await computeFileSha256(options.tarPath)
  if (actualTarSha256 !== expectedSha256 || manifest.tarSha256 !== expectedSha256 || actualTarSha256 !== manifest.tarSha256) {
    throw new Error(
      `Artifact SHA-256 mismatch (actual=${actualTarSha256}, manifest=${manifest.tarSha256}, expected=${expectedSha256})`,
    )
  }

  // Check 2: manifest.gitSha must match target commit SHA
  if (manifest.gitSha !== expectedGitSha) {
    throw new Error(`Artifact gitSha mismatch (manifest=${manifest.gitSha}, expected=${expectedGitSha})`)
  }

  // Pre-unpack check on manifest.basePath
  if (manifest.basePath !== expectedBasePath) {
    throw new Error(`Artifact manifest basePath mismatch (manifest="${manifest.basePath}", expected="${expectedBasePath}")`)
  }

  // Guard tar archive entries before extracting
  assertSafeTarArchive(options.tarPath)

  await rm(options.stagingDir, { recursive: true, force: true })
  await mkdir(options.stagingDir, { recursive: true })

  try {
    execFileSync('tar', ['-xzf', options.tarPath, '-C', options.stagingDir], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    // Check 3: routes-manifest.json basePath === expectedBasePath
    const stagedBasePath = await readRoutesManifestBasePath(options.stagingDir)
    if (stagedBasePath !== expectedBasePath) {
      throw new Error(
        `Artifact routes-manifest.json basePath mismatch (artifact="${stagedBasePath}", expected="${expectedBasePath}")`,
      )
    }

    // Check 4: BUILD_ID exists and is non-empty
    const buildId = await assertBuildIdPresent(options.stagingDir)

    // Check 5: all symlinks under .next.staging/node_modules/ are relative, non-dangling, and inside $ROOT_DIR/node_modules/
    await verifyStagingSymlinks(options.stagingDir, options.rootDir)

    return { manifest, buildId }
  } catch (error) {
    await rm(options.stagingDir, { recursive: true, force: true })
    throw error
  }
}

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'

type Manifest = { path: string; sha256: string }[]

async function sortedFiles(root: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true })
  const paths: string[] = []
  for (const entry of entries) {
    const name = join(prefix, entry.name)
    if (entry.isFile()) paths.push(name)
    else if (entry.isDirectory()) paths.push(...await sortedFiles(root, name))
    else throw new Error(`Unsupported media entry: ${name}`)
  }
  return paths.sort()
}

async function checksum(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function manifest(root: string): Promise<Manifest> {
  const files = ['yyh.db', ...(await sortedFiles(join(root, 'media'))).map((name) => join('media', name))]
  return Promise.all(files.map(async (path) => ({ path, sha256: await checksum(join(root, path)) })))
}

async function copyMedia(source: string, target: string): Promise<void> {
  await mkdir(target, { mode: 0o700 })
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const input = join(source, entry.name)
    const output = join(target, entry.name)
    if (entry.isDirectory()) await copyMedia(input, output)
    else if (entry.isFile()) await copyFile(input, output)
    else throw new Error(`Unsupported media entry: ${entry.name}`)
  }
}

async function inNewDirectory(destination: string, action: () => Promise<void>): Promise<void> {
  await mkdir(destination, { mode: 0o700 })
  try {
    await action()
  } catch (error) {
    await rm(destination, { recursive: true, force: true })
    throw error
  }
}

function separate(source: string, destination: string): void {
  const path = relative(resolve(source), resolve(destination))
  if (!path || (path !== '..' && !path.startsWith(`..${sep}`))) {
    throw new Error('Destination must be outside the source directory')
  }
}

export async function createBackup({ database, media, destination }: {
  database: string; media: string; destination: string
}): Promise<void> {
  separate(media, destination)
  await inNewDirectory(destination, async () => {
    const db = new DatabaseSync(database, { readOnly: true })
    try {
      await backup(db, join(destination, 'yyh.db'))
    } finally {
      db.close()
    }
    await copyMedia(media, join(destination, 'media'))
    await writeFile(join(destination, 'manifest.json'), JSON.stringify(await manifest(destination)), { mode: 0o600 })
  })
}

export async function verifyBackup(snapshot: string): Promise<string> {
  const expected = await readFile(join(snapshot, 'manifest.json'), 'utf8')
  if (expected !== JSON.stringify(await manifest(snapshot))) throw new Error('Backup checksum verification failed')
  return expected
}

const PRE_DEPLOY_SNAPSHOT = /^pre-deploy-\d{8}T\d{6}Z$/

export type PruneResult = { kept: string[]; deleted: string[]; skipped: string[] }

export async function pruneBackups({ root, keep = 7, dryRun = false, onLog }: {
  root: string
  keep?: number
  dryRun?: boolean
  onLog?: (message: string) => void
}): Promise<PruneResult> {
  const log = onLog ?? (() => {})
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be a positive integer')

  const snapshots = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && PRE_DEPLOY_SNAPSHOT.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  const kept = snapshots.slice(-keep)
  const result: PruneResult = { kept, deleted: [], skipped: [] }
  if (snapshots.length <= keep) {
    log(`${snapshots.length} snapshot(s) found in ${root}; nothing exceeds keep=${keep}`)
    return result
  }

  // The lexicographically newest snapshot is protected unconditionally.
  const protectedSnapshot = snapshots[snapshots.length - 1]
  for (const name of snapshots.slice(0, -keep)) {
    if (name === protectedSnapshot) continue
    const snapshot = join(root, name)
    try {
      await verifyBackup(snapshot)
    } catch (error) {
      log(`WARN: keeping ${name}: ${error instanceof Error ? error.message : error}`)
      result.skipped.push(name)
      continue
    }
    if (dryRun) {
      log(`dry-run: would delete ${name}`)
    } else {
      await rm(snapshot, { recursive: true, force: true })
      log(`deleted ${name}`)
    }
    result.deleted.push(name)
  }
  log(`kept ${result.kept.length}, deleted ${result.deleted.length}, skipped ${result.skipped.length}`)
  return result
}

export async function restoreBackup(snapshot: string, destination: string): Promise<void> {
  separate(snapshot, destination)
  const expected = await verifyBackup(snapshot)
  await inNewDirectory(destination, async () => {
    await copyFile(join(snapshot, 'yyh.db'), join(destination, 'yyh.db'))
    await copyMedia(join(snapshot, 'media'), join(destination, 'media'))
    if (expected !== JSON.stringify(await manifest(destination))) throw new Error('Restored checksum verification failed')
  })
}

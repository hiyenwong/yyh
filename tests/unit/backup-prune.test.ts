import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createBackup, pruneBackups } from '../../src/lib/payload/backup'

let workspace = ''
let backupRoot = ''
const snapshots = Array.from({ length: 10 }, (_, i) => `pre-deploy-202601${String(10 + i)}T000000Z`)

async function snapshotNames(): Promise<string[]> {
  return (await readdir(backupRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'yyh-prune-test-'))
  const media = join(workspace, 'media')
  await mkdir(media)
  const database = join(workspace, 'yyh.db')
  const db = new DatabaseSync(database)
  db.exec('CREATE TABLE probe (id INTEGER)')
  db.close()
  backupRoot = join(workspace, 'backups')
  await mkdir(backupRoot)
  for (const name of snapshots) {
    await createBackup({ database, media, destination: join(backupRoot, name) })
  }
  await mkdir(join(backupRoot, 'manual-20260101T000000Z'))
  await mkdir(join(backupRoot, 'pre-deploy-not-a-timestamp'))
  await writeFile(join(backupRoot, 'pre-deploy-20260120T000000Z'), 'not a directory')
})

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true })
})

it('keeps everything when the snapshot count does not exceed --keep', async () => {
  const result = await pruneBackups({ root: backupRoot, keep: 10 })
  expect(result.deleted).toEqual([])
  expect(result.skipped).toEqual([])
  expect(await snapshotNames()).toEqual([...snapshots, 'manual-20260101T000000Z', 'pre-deploy-not-a-timestamp'].sort())
})

it('dry-run only reports what it would delete and protects the newest snapshot', async () => {
  const result = await pruneBackups({ root: backupRoot, keep: 7, dryRun: true })
  expect(result.deleted).toEqual(snapshots.slice(0, 3))
  expect(result.kept).toEqual(snapshots.slice(-7))
  expect(await snapshotNames()).toContain(snapshots[0])
  expect((await readdir(backupRoot)).filter((name) => name === snapshots[0])).toHaveLength(1)
})

it('deletes only the oldest snapshots beyond --keep, leaving non-matching entries alone', async () => {
  const result = await pruneBackups({ root: backupRoot, keep: 3 })
  expect(result.deleted).toEqual(snapshots.slice(0, 7))
  expect(result.kept).toEqual(snapshots.slice(-3))
  expect(await snapshotNames()).toEqual([...snapshots.slice(-3), 'manual-20260101T000000Z', 'pre-deploy-not-a-timestamp'].sort())
})

it('keeps a snapshot whose verification fails instead of deleting it', async () => {
  const tampered = snapshots[snapshots.length - 3]
  await writeFile(join(backupRoot, tampered, 'yyh.db'), 'tampered')
  const result = await pruneBackups({ root: backupRoot, keep: 1 })
  expect(result.deleted).toEqual([snapshots[snapshots.length - 2]])
  expect(result.kept).toEqual([snapshots[snapshots.length - 1]])
  expect(result.skipped).toEqual([tampered])
  expect(await snapshotNames()).toContain(tampered)
})

it('rejects a non-positive keep count', async () => {
  await expect(pruneBackups({ root: backupRoot, keep: 0 })).rejects.toThrow('keep must be a positive integer')
})

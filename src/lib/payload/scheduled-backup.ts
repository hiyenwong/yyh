import { mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createBackup, verifyBackup } from './backup'

type BackupPaths = Parameters<typeof createBackup>[0]

async function snapshot(paths: BackupPaths): Promise<void> {
  const existing = await stat(paths.destination, { throwIfNoEntry: false })
  if (existing) {
    await verifyBackup(paths.destination)
    return
  }
  const staging = await mkdtemp(join(dirname(paths.destination), '.pending-'))
  try {
    const target = join(staging, 'snapshot')
    await createBackup({ ...paths, destination: target })
    await verifyBackup(target)
    await rename(target, paths.destination)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

async function prune(root: string, keep: number): Promise<void> {
  const snapshots = (await readdir(root, { withFileTypes: true }))
    .filter((item) => item.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(item.name))
    .map(({ name }) => name).sort().reverse()
  for (const name of snapshots.slice(keep)) {
    const expired = join(root, name)
    await verifyBackup(expired)
    await rm(expired, { recursive: true })
  }
}

export async function runScheduledBackup(paths: BackupPaths, now = new Date()): Promise<void> {
  const today = now.toISOString().slice(0, 10)
  const monday = new Date(now)
  monday.setUTCDate(now.getUTCDate() - (now.getUTCDay() + 6) % 7)
  const week = monday.toISOString().slice(0, 10)
  const daily = join(paths.destination, 'daily')
  const weekly = join(paths.destination, 'weekly')
  await Promise.all([
    mkdir(daily, { recursive: true, mode: 0o700 }),
    mkdir(weekly, { recursive: true, mode: 0o700 }),
  ])
  const saved = join(daily, today)
  await snapshot({ ...paths, destination: saved })
  await snapshot({ database: join(saved, 'yyh.db'), media: join(saved, 'media'), destination: join(weekly, week) })
  await prune(daily, 7)
  await prune(weekly, 4)
}

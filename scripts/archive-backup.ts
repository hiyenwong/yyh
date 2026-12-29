import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runScheduledBackup } from '../src/lib/payload/scheduled-backup'
import { getEnv } from '../src/lib/env'
import { createBackup, pruneBackups, restoreBackup } from '../src/lib/payload/backup'

const [operation, target, destination, ...rest] = process.argv.slice(2)
if ((operation === 'create' || operation === 'scheduled') && target && !destination) {
  const env = getEnv()
  const database = env.DATABASE_URL.startsWith('file://')
    ? fileURLToPath(env.DATABASE_URL) : resolve(env.DATABASE_URL.slice('file:'.length))
  const save = operation === 'scheduled' ? runScheduledBackup : createBackup
  await save({ database, media: resolve(env.MEDIA_DIR), destination: resolve(target) })
} else if (operation === 'restore' && target && destination) {
  await restoreBackup(resolve(target), resolve(destination))
} else if (operation === 'prune' && target) {
  let keep = 7
  let dryRun = false
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index]
    if (arg === '--') continue
    if (arg === '--keep') {
      const value = rest[index + 1]
      if (!value || !/^\d+$/.test(value)) throw new Error('--keep requires a positive integer')
      keep = Number(value)
      index++
    } else if (arg === '--dry-run') {
      dryRun = true
    } else {
      throw new Error(`Unknown prune option: ${arg}`)
    }
  }
  await pruneBackups({
    root: resolve(target),
    keep,
    dryRun,
    onLog: (message) => console.log(`[prune] ${message}`),
  })
} else {
  throw new Error('Use create <new-backup-dir>, scheduled <backup-root>, restore <backup-dir> <new-restore-dir>, or prune <backup-root> [--keep N] [--dry-run]')
}

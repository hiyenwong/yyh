import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getEnv } from '../src/lib/env'
import { createBackup, restoreBackup } from '../src/lib/payload/backup'

const [operation, target, destination] = process.argv.slice(2)
if (operation === 'create' && target && !destination) {
  const env = getEnv()
  const database = env.DATABASE_URL.startsWith('file://')
    ? fileURLToPath(env.DATABASE_URL) : resolve(env.DATABASE_URL.slice('file:'.length))
  await createBackup({ database, media: resolve(env.MEDIA_DIR), destination: resolve(target) })
} else if (operation === 'restore' && target && destination) {
  await restoreBackup(resolve(target), resolve(destination))
} else {
  throw new Error('Use create <new-backup-dir> or restore <backup-dir> <new-restore-dir>')
}

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { createBackup, restoreBackup } from '../../../src/lib/payload/backup'

it('restores checked SQLite and media files to a new directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yyh-backup-test-'))
  try {
    const database = join(root, 'active.db')
    const media = join(root, 'active-media')
    await mkdir(media)
    await writeFile(join(media, 'work.webp'), 'archive original')
    const db = new DatabaseSync(database)
    db.exec("PRAGMA journal_mode = WAL; CREATE TABLE title (value TEXT); INSERT INTO title VALUES ('Archive');")
    const snapshot = join(root, 'snapshot')
    try {
      await createBackup({ database, media, destination: snapshot })
      const restored = join(root, 'restored')
      await restoreBackup(snapshot, restored)
      const reopened = new DatabaseSync(join(restored, 'yyh.db'), { readOnly: true })
      expect(reopened.prepare('SELECT value FROM title').get()).toMatchObject({ value: 'Archive' })
      reopened.close()
      await expect(readFile(join(restored, 'media/work.webp'), 'utf8')).resolves.toBe('archive original')
      await writeFile(join(snapshot, 'media/work.webp'), 'tampered')
      await expect(restoreBackup(snapshot, join(root, 'tampered'))).rejects.toThrow('checksum')
      await expect(restoreBackup(snapshot, restored)).rejects.toThrow()
    } finally {
      db.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps the newest seven daily and four weekly verified snapshots and retries safely', async () => {
  const { runScheduledBackup } = await import('../../../src/lib/payload/scheduled-backup')
  const root = await mkdtemp(join(tmpdir(), 'yyh-rotation-test-'))
  const media = join(root, 'media')
  const database = join(root, 'live.db')
  const destination = join(root, 'snapshots')
  try {
    await mkdir(media)
    const db = new DatabaseSync(database)
    db.exec('CREATE TABLE works (title TEXT)')
    db.close()
    for (let day = 1; day <= 29; day += 4) {
      await runScheduledBackup({ database, media, destination }, new Date(Date.UTC(2026, 5, day)))
    }
    const { readdir } = await import('node:fs/promises')
    expect((await readdir(join(destination, 'daily'))).sort()).toEqual([
      '2026-06-05', '2026-06-09', '2026-06-13', '2026-06-17',
      '2026-06-21', '2026-06-25', '2026-06-29',
    ])
    expect((await readdir(join(destination, 'weekly'))).sort()).toEqual([
      '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29',
    ])
    await runScheduledBackup({ database, media, destination }, new Date('2026-06-29T23:00:00Z'))
    await restoreBackup(join(destination, 'weekly', '2026-06-29'), join(root, 'restored'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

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

import { chmod, copyFile, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { createBackup, restoreBackup, verifyBackup } from '../../../src/lib/payload/backup'

const execFileAsync = promisify(execFile)

async function seed(root: string, wal = true): Promise<{ database: string; media: string }> {
  const database = join(root, 'live.db')
  const media = join(root, 'media')
  await mkdir(media, { recursive: true })
  await writeFile(join(media, 'work.webp'), 'archive original')
  const db = new DatabaseSync(database)
  db.exec(`CREATE TABLE works (title TEXT); INSERT INTO works VALUES ('one');${wal ? ' PRAGMA journal_mode = WAL;' : ''}`)
  db.close()
  return { database, media }
}

it('WAL 活连接（不 checkpoint）下 createBackup/restoreBackup 完整且快照独立可恢复', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yyh-wal-backup-'))
  try {
    const { database, media } = await seed(root)
    const live = new DatabaseSync(database) // 保持连接打开，故意不 checkpoint
    live.exec("INSERT INTO works VALUES ('two')")
    const snapshot = join(root, 'snapshot')
    await createBackup({ database, media, destination: snapshot })
    // 快照库独立可恢复：无侧文件也能只读打开，journal_mode 随内容为 wal
    await expect(verifyBackup(snapshot)).resolves.toContain('work.webp')
    const reopened = new DatabaseSync(join(snapshot, 'yyh.db'), { readOnly: true })
    const mode = reopened.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
    const rows = reopened.prepare('SELECT COUNT(*) c FROM works').get() as { c: number }
    reopened.close()
    expect(mode.journal_mode).toBe('wal')
    expect(rows.c).toBe(2)
    const restored = join(root, 'restored')
    await restoreBackup(snapshot, restored)
    const check = new DatabaseSync(join(restored, 'yyh.db'), { readOnly: true })
    expect((check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok')
    check.close()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('持写锁进程内 backup 仍然成功，快照为某一已提交状态', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yyh-wal-lock-'))
  try {
    const { database, media } = await seed(root)
    const holder = new DatabaseSync(database)
    holder.exec('BEGIN IMMEDIATE; INSERT INTO works VALUES (\'locked\')')
    const snapshot = join(root, 'snapshot')
    await createBackup({ database, media, destination: snapshot }) // backup 不等写锁
    holder.exec('ROLLBACK')
    holder.close()
    const db = new DatabaseSync(join(snapshot, 'yyh.db'), { readOnly: true })
    expect((db.prepare('SELECT COUNT(*) c FROM works').get() as { c: number }).c).toBe(1)
    db.close()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('busy_timeout 三态：0 立即 BUSY、预算内释放成功、超预算 BUSY', async () => {
  const root = await mkdtemp(join(tmpdir(), 'yyh-busy-timeout-'))
  try {
    const { database } = await seed(root)
    const holder = new DatabaseSync(database)
    const noWait = new DatabaseSync(database)
    const waiting = new DatabaseSync(database)
    holder.exec('BEGIN IMMEDIATE')
    // 态 1：timeout=0 立即失败
    noWait.exec('PRAGMA busy_timeout = 0')
    expect(() => noWait.prepare('INSERT INTO works VALUES (?)').run('x')).toThrow(/locked|busy/i)
    // 态 2：timeout=5000，持锁方 3 秒内释放 → 成功
    waiting.exec('PRAGMA busy_timeout = 5000')
    const released = Date.now()
    holder.exec('COMMIT')
    expect(() => waiting.prepare('INSERT INTO works VALUES (?)').run('y')).not.toThrow()
    expect(Date.now() - released).toBeLessThan(5_000)
    // 态 3：再持锁不放，timeout=200 → 等约预算后 BUSY
    holder.exec('BEGIN IMMEDIATE')
    waiting.exec('PRAGMA busy_timeout = 200')
    const start = Date.now()
    expect(() => waiting.prepare('INSERT INTO works VALUES (?)').run('z')).toThrow(/locked|busy/i)
    expect(Date.now() - start).toBeGreaterThanOrEqual(150)
    holder.exec('ROLLBACK')
    noWait.close()
    waiting.close()
    holder.close()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('热 WAL 四组合：仅缺 -shm 且目录只读时只读备份 CANTOPEN，其余成功或自行恢复', async () => {
  if (process.getuid && process.getuid() === 0) return // root 绕过权限位，测试无效
  const root = await mkdtemp(join(tmpdir(), 'yyh-hot-wal-'))
  try {
    const database = join(root, 'hot.db')
    // 子进程写 WAL 后写 ready 并挂起；父进程 SIGKILL——真崩溃现场：热 -wal/-shm、库文件保持 0444 前提由用例设置
    const ready = join(root, 'ready')
    const child = execFileAsync(process.execPath, ['-e', `
      const { DatabaseSync } = require('node:sqlite')
      const db = new DatabaseSync(${JSON.stringify(database)})
      db.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('hot')")
      require('node:fs').writeFileSync(${JSON.stringify(ready)}, 'hot')
      setInterval(() => {}, 1000)
    `], { maxBuffer: 1024 * 1024 })
    while (!(await stat(ready).then(() => true, () => false))) await new Promise((resolve) => setTimeout(resolve, 20))
    child.child.kill('SIGKILL')
    await child.catch(() => undefined)
    // 校验热 WAL 前提成立
    expect((await stat(database)).mode & 0o777).toBe(0o644) // 崩溃前由创建者持有；0444 由下列用例在副本上设置
    const combos: { shm: boolean; writable: boolean; expectCantOpen: boolean }[] = [
      { shm: true, writable: true, expectCantOpen: false },
      { shm: true, writable: false, expectCantOpen: false },
      { shm: false, writable: true, expectCantOpen: false },
      { shm: false, writable: false, expectCantOpen: true },
    ]
    for (const combo of combos) {
      const dir = join(root, `case-shm${combo.shm ? 1 : 0}-w${combo.writable ? 1 : 0}`)
      await mkdir(dir)
      const media = join(dir, 'media')
      await mkdir(media)
      await writeFile(join(media, 'work.webp'), 'archive original')
      const db = join(dir, 'yyh.db')
      await copyFile(database, db)
      if (combo.shm) await copyFile(`${database}-shm`, `${db}-shm`)
      await copyFile(`${database}-wal`, `${db}-wal`)
      // 真前提：db 与全部侧文件 0444（方案 c5：0444 同适用 db 与侧文件）
      await chmod(db, 0o444)
      await chmod(`${db}-wal`, 0o444)
      if (combo.shm) await chmod(`${db}-shm`, 0o444)
      if (!combo.writable) await chmod(dir, 0o555)
      // destination 必须放在只读目录之外，否则 mkdir(destination) 的 EACCES 会掩盖被测的打开行为
      const attempt = createBackup({ database: db, media, destination: join(root, `out-shm${combo.shm ? 1 : 0}-w${combo.writable ? 1 : 0}`) })
      try {
        await attempt.then(
          async () => {
            if (combo.expectCantOpen) throw new Error(`combo ${JSON.stringify(combo)} should have failed`)
            const restored = join(root, `out-shm${combo.shm ? 1 : 0}-w${combo.writable ? 1 : 0}`, 'yyh.db')
            const check = new DatabaseSync(restored, { readOnly: true })
            expect((check.prepare('SELECT v FROM t').get() as { v: string }).v).toBe('hot')
            check.close()
          },
          (error: unknown) => {
            if (!combo.expectCantOpen) throw error
            expect(String(error)).toMatch(/CantOpen|unable to open|EACCES/i)
          },
        )
      } finally {
        if (!combo.writable) await chmod(dir, 0o755)
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

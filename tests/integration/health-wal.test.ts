import { execFileSync } from 'node:child_process'
import { fstatSync, renameSync, rmSync, statSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET } from '../../src/app/(payload)/api/health/route'

// HIY-145：健康检查若在服务进程内用另一份 SQLite（node:sqlite）开关同一个库，close() 会按 POSIX fcntl
// 语义丢掉服务端 libsql 连接的文件锁。之后任何外部进程读写打开并正常关闭，都会以为自己是最后一个连接而
// 删掉 WAL；服务端继续写入照样成功，但落在已删除的文件里，重启即丢。
// 这里的「服务端连接」与应用一样取自适配器解析出的 @libsql/client；外部进程是真实的子进程。

type Client = {
  execute: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>
  close: () => void
}

const adapterRequire = createRequire(createRequire(resolve('package.json')).resolve('@payloadcms/db-sqlite'))
const { createClient } = adapterRequire('@libsql/client') as { createClient: (config: { url: string }) => Client }

let directory: string
let database: string
let server: Client

function externalProcess(script: string): string {
  return execFileSync(process.execPath, ['--no-warnings', '-e', script, database], { encoding: 'utf8' }).trim()
}

// 与 `sqlite3 yyh.db .tables` 同类：读写打开、读一下、正常关闭。
const openReadWriteAndClose = () =>
  externalProcess(`const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(process.argv[1], { timeout: 5000 })
db.prepare('SELECT name FROM sqlite_master').all()
db.close()`)

const rowsSeenByAnotherProcess = () =>
  Number(externalProcess(`const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(process.argv[1], { readOnly: true, timeout: 5000 })
console.log(db.prepare('SELECT count(*) AS c FROM notes').get().c)
db.close()`))

// 本进程指向该库文件的描述符数。用 fstat 逐个比对：跨平台，且不像另开文件那样会影响 POSIX 锁。
function databaseDescriptors(): number {
  const { dev, ino } = statSync(database)
  let count = 0
  for (let fd = 0; fd < 1024; fd += 1) {
    try {
      const stat = fstatSync(fd)
      if (stat.dev === dev && stat.ino === ino) count += 1
    } catch {
      // 未打开的描述符号
    }
  }
  return count
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'yyh-health-wal-'))
  database = join(directory, 'yyh.db')
  vi.stubEnv('DATABASE_URL', pathToFileURL(database).href)
  server = createClient({ url: pathToFileURL(database).href })
  await server.execute('PRAGMA journal_mode = WAL')
  await server.execute('CREATE TABLE notes (id INTEGER PRIMARY KEY)')
  await server.execute('INSERT INTO notes DEFAULT VALUES')
})

afterEach(async () => {
  server.close()
  vi.unstubAllEnvs()
  await rm(directory, { recursive: true, force: true })
})

it('keeps later committed writes after a health check and an external SQLite process', async () => {
  expect((await GET()).status).toBe(200)
  openReadWriteAndClose()

  await server.execute('INSERT INTO notes DEFAULT VALUES')

  expect(rowsSeenByAnotherProcess()).toBe(2)
  // 「重启」：服务端连接关掉后，写入仍须在库里。
  server.close()
  expect(rowsSeenByAnotherProcess()).toBe(2)
})

it('stays safe across repeated health checks', async () => {
  for (let round = 0; round < 5; round += 1) {
    expect((await GET()).status).toBe(200)
    openReadWriteAndClose()
    await server.execute('INSERT INTO notes DEFAULT VALUES')
  }

  expect(rowsSeenByAnotherProcess()).toBe(6)
})

// libsql 0.4.7 的 close() 要到 GC 才真正释放描述符，每次探测开一个新连接会堆积。
it('does not open more of the database with every health check', async () => {
  await GET()
  const afterFirst = databaseDescriptors()

  for (let round = 0; round < 50; round += 1) await GET()

  expect(databaseDescriptors()).toBe(afterFirst)
})

// 连接是复用的：库文件没了或换了一个（如还原）时，不能继续守着旧文件报 ok。
it('follows the database file when it disappears or is replaced', async () => {
  await GET()

  externalProcess(`const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(process.argv[1] + '.next')
db.exec('CREATE TABLE restored (id INTEGER)')
db.close()`)
  server.close()
  rmSync(`${database}-wal`, { force: true })
  rmSync(`${database}-shm`, { force: true })
  renameSync(`${database}.next`, database)
  expect(databaseDescriptors()).toBe(0)
  expect((await GET()).status).toBe(200)
  expect(databaseDescriptors()).toBe(1)

  rmSync(database)
  expect((await GET()).status).toBe(503)
})

// 常驻的探测连接若停在读事务里，会钉住 WAL，使它只增不减。
it('holds no read transaction between health checks', async () => {
  expect((await GET()).status).toBe(200)
  await server.execute('INSERT INTO notes DEFAULT VALUES')

  const checkpoint = externalProcess(`const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync(process.argv[1], { timeout: 1000 })
console.log(JSON.stringify(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()))
db.close()`)

  expect(JSON.parse(checkpoint)).toMatchObject({ busy: 0, log: 0 })
})

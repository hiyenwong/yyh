import { AsyncLocalStorage } from 'node:async_hooks'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { APIError, type CollectionSlug, type GlobalSlug, type Payload, type PayloadRequest } from 'payload'

// HIY-78 应用层缓解：互斥串行化 + 失败连接驱逐换新 + 写后独立读回核验 + 结构化告警信号。
//
// 背景（上游缺陷，本模块不改依赖、不打补丁，仅做应用层缓解）：
// 1. @libsql/client 0.14.0：一次失败的 BEGIN 或 SQLITE_BUSY 会留下未重置语句毒化连接，并滞留在 client.#db 中被复用。
// 2. @payloadcms/drizzle 3.94.2：commitTransaction 与 beginTransaction 吞掉 COMMIT 阶段错误，把已回滚报告为成功。
// 3. @payloadcms/db-sqlite 3.94.2：busy_timeout 只设在首个连接，后续事务连接实测为 0。
//
// 手段与边界（如实记录，严禁宣称可靠事务边界）：
// - 串行化本模块接入的多步写入流程（单语发布、配对语言保存、批量下架、还原/恢复草稿），
//   单语句写入与其他未接入模块不参与；互斥仅限单进程内，多实例部署各持各锁。
// - 任何重试或错误恢复路径在再次写入前，先驱逐可能已毒化的 SQLite client 并通过 adapter.connect({ hotReload: true })
//   换取全新连接（同时恢复 PRAGMA busy_timeout），严禁复用原毒化连接重试。
// - 写后独立读回核验使用一条独立新建的只读 @libsql/client 连接（PRAGMA query_only = ON），既完全绕开
//   Payload/Drizzle 与主 client 句柄（可检出毒化连接未落盘写入），又与主连接共享同一份 libsql SQLite
//   动态库实例，避免在同进程内混用 node:sqlite 与 libsql 触发 POSIX fcntl 锁丢失和 WAL -shm/-wal 误删。
// - 不引入事务边界：defaultBeginTransaction 仍返回 null，流程内多语句序列仍非原子。本方案降低公开行/版本/关联写入的
//   部分失败窗口，并在核验失败时报错并输出结构化告警，不宣称可靠事务边界。
// - 残余风险（详见 docs/hiy78-mitigation-report.md）：若未受保护的并发路径在驱逐前继续往已毒化连接写入，
//   delete/WAL 模式下均可能发生隐式未提交事务与写锁泄漏；极端场景下重试仍可能持续失败或读回不一致。

export type WriteTarget = { collection: CollectionSlug; id: number | string } | { global: GlobalSlug }

export type Hiy78AlertEvent =
  | 'HIY78_CONNECTION_EVICTED'
  | 'HIY78_CONNECTION_EVICTION_FAILED'
  | 'HIY78_CONNECTION_EVICTION_UNSUPPORTED'
  | 'HIY78_WRITE_RETRY'
  | 'HIY78_WRITE_RETRY_EXHAUSTED'
  | 'HIY78_READBACK_MISMATCH'
  | 'HIY78_PUTBACK_FAILED'
  | 'HIY78_LOCK_WATCHDOG_RELEASE'

export type SqliteAdapterInternals = {
  client?: { close?: () => void; closed?: boolean; execute?: (stmt: string) => Promise<unknown> }
  clientConfig?: { url?: string }
  drizzle?: unknown
  sessions?: Record<string, { db?: unknown } | undefined>
  connect?: (options?: { hotReload?: boolean }) => Promise<void>
  execute?: (args: { drizzle?: unknown; raw?: string }) => Promise<unknown>
  tableNameMap?: Map<string, string>
  versionsSuffix?: string
}

export interface EvictionResult {
  evicted: boolean
  reason: string
  target?: string
  previousClosed: boolean
  clientReplaced: boolean
  activeSessions: number
  error?: string
}

type LibsqlExecuteResult = { rows: Record<string, unknown>[] }
type LibsqlClientLike = {
  closed: boolean
  close: () => void
  execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<LibsqlExecuteResult>
}
type CreateLibsqlClient = (config: { url: string }) => LibsqlClientLike

let cachedCreateClient: CreateLibsqlClient | undefined

// 服务进程内打开应用库只准走这里：与适配器同一份 libsql（SQLite）实例。另用一份 SQLite（如 node:sqlite）
// 开关同一个库，会丢掉服务端连接的文件锁，之后外部进程能删掉仍在用的 WAL，已提交写入丢失（HIY-145）。
export function getLibsqlCreateClient(): CreateLibsqlClient {
  if (!cachedCreateClient) {
    const req = createRequire(resolve(process.cwd(), 'package.json'))
    const adapterReq = createRequire(req.resolve('@payloadcms/db-sqlite'))
    cachedCreateClient = (adapterReq('@libsql/client') as { createClient: CreateLibsqlClient }).createClient
  }
  return cachedCreateClient
}

export interface DiskReader {
  get<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, args?: unknown[]): Promise<T | undefined>
  all<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, args?: unknown[]): Promise<T[]>
}

export function writeTargetKey(target: WriteTarget): string {
  return 'collection' in target ? `collection:${target.collection}:${target.id}` : `global:${target.global}`
}

export function logHiy78Alert(
  logger: Payload['logger'] | undefined,
  level: 'warn' | 'error',
  event: Hiy78AlertEvent,
  details: Record<string, unknown>,
  message: string,
): void {
  if (!logger) return
  logger[level]({
    component: 'hiy78-mitigation',
    hiy78Event: event,
    ...details,
    msg: `[HIY-78] ${event}: ${message}`,
  })
}

export function isDatabaseOrUnknownError(err: unknown): boolean {
  if (err instanceof WriteNotOnDiskError) return true
  if (err instanceof APIError && err.status >= 400 && err.status < 500) return false
  return true
}

const writeQueues = new Map<string, Promise<void>>()
// 真正按异步调用链隔离的已持锁集合，避免并发请求在持有者 await 期间误判为重入。
const heldKeys = new AsyncLocalStorage<Set<string>>()

type HeldLockEntry = { key: string; release: () => void }
const heldLockContextKey = 'hiy78WriteLock'
// Globals have no afterError hook; beforeChange hooks are wrapped with releaseLockOnError, and this
// watchdog backstops any internal Payload write failure that bypasses afterChange.
export const defaultLockWatchdogMs = 90_000

export function isLockHeldByRequest(req: PayloadRequest | undefined, key: string): boolean {
  const entry = (req?.context as Record<string, unknown> | undefined)?.[heldLockContextKey] as HeldLockEntry | undefined
  return entry?.key === key
}

async function acquireFifo(key: string): Promise<() => void> {
  const previous = writeQueues.get(key)
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const tail = (previous ?? Promise.resolve()).then(() => gate)
  writeQueues.set(key, tail)
  await previous
  let released = false
  return () => {
    if (released) return
    released = true
    release()
    if (writeQueues.get(key) === tail) writeQueues.delete(key)
  }
}

export async function withSerializedWrite<T>(key: string, run: () => Promise<T>, req?: PayloadRequest): Promise<T> {
  const currentHeld = heldKeys.getStore()
  if (currentHeld?.has(key) || isLockHeldByRequest(req, key)) {
    return run()
  }
  const release = await acquireFifo(key)
  const nextHeld = new Set(currentHeld)
  nextHeld.add(key)
  try {
    return await heldKeys.run(nextHeld, run)
  } finally {
    release()
  }
}

// 跨 hook（beforeOperation → afterChange / afterError）持有同一把锁；同请求重入返回 no-op。
export async function holdWriteLock(
  req: PayloadRequest,
  target: WriteTarget,
  watchdogMs = defaultLockWatchdogMs,
): Promise<() => void> {
  const key = writeTargetKey(target)
  const context = req.context as Record<string, unknown>
  const existing = context[heldLockContextKey] as HeldLockEntry | undefined
  if (existing?.key === key || heldKeys.getStore()?.has(key)) return () => {}
  const release = await acquireFifo(key)
  let settled = false
  const watchdog = setTimeout(() => {
    if (settled) return
    settled = true
    if ((context[heldLockContextKey] as HeldLockEntry | undefined)?.key === key) {
      delete context[heldLockContextKey]
    }
    logHiy78Alert(
      req.payload.logger,
      'error',
      'HIY78_LOCK_WATCHDOG_RELEASE',
      { target: key, timeoutMs: watchdogMs },
      `Write lock ${key} was not released within ${watchdogMs}ms and was force-released.`,
    )
    release()
  }, watchdogMs)
  watchdog.unref?.()
  const done = () => {
    if (settled) return
    settled = true
    clearTimeout(watchdog)
    if ((context[heldLockContextKey] as HeldLockEntry | undefined)?.key === key) {
      delete context[heldLockContextKey]
    }
    release()
  }
  context[heldLockContextKey] = { key, release: done } satisfies HeldLockEntry
  return done
}

export function releaseWriteLock(req: PayloadRequest): void {
  const context = req.context as Record<string, unknown>
  const entry = context[heldLockContextKey] as HeldLockEntry | undefined
  if (entry) {
    delete context[heldLockContextKey]
    entry.release()
  }
}

// Wraps a hook (such as a Global beforeValidate/beforeChange hook, which has no afterError counterpart)
// so that throwing immediately releases any held write lock instead of waiting for the watchdog.
export function releaseLockOnError<THook extends (...args: never[]) => unknown>(hook: THook): THook {
  return (async (...args: unknown[]) => {
    try {
      return await (hook as unknown as (...a: unknown[]) => unknown)(...args)
    } catch (err) {
      const req = (args[0] as { req?: PayloadRequest } | undefined)?.req
      if (req) releaseWriteLock(req)
      throw err
    }
  }) as unknown as THook
}

// Wraps a Global field validate function so returning a validation error or throwing during a save
// immediately releases any held write lock instead of waiting for the 90s watchdog.
export function releaseLockOnValidationFailure<TValidate extends (...args: never[]) => unknown>(validate: TValidate): TValidate {
  return (async (value: unknown, options: { event?: string; req?: PayloadRequest }) => {
    try {
      const result = await (validate as unknown as (v: unknown, o: unknown) => unknown)(value, options)
      if (result !== true && options?.event !== 'onChange' && options?.req) {
        releaseWriteLock(options.req)
      }
      return result
    } catch (err) {
      if (options?.req) releaseWriteLock(options.req)
      throw err
    }
  }) as unknown as TValidate
}

const evictionsInFlight = new WeakMap<object, Promise<EvictionResult>>()

// 强制驱逐可能已毒化的 @libsql/client 单连接实例，并通过适配器原生 connect({ hotReload: true })
// 建立全新连接（同时恢复 PRAGMA busy_timeout 与 drizzle 实例绑定），严禁在原连接上重试。
export async function evictSqliteClient(payload: Payload, reason: string, target?: string): Promise<EvictionResult> {
  const adapter = payload.db as unknown as SqliteAdapterInternals | undefined
  if (!adapter || typeof adapter.connect !== 'function' || !adapter.client) {
    logHiy78Alert(
      payload.logger,
      'warn',
      'HIY78_CONNECTION_EVICTION_UNSUPPORTED',
      { reason, target },
      `Adapter does not expose a replaceable SQLite client during ${reason}.`,
    )
    return {
      evicted: false,
      reason,
      target,
      previousClosed: false,
      clientReplaced: false,
      activeSessions: 0,
    }
  }
  const existing = evictionsInFlight.get(adapter)
  if (existing) return existing
  const promise = (async (): Promise<EvictionResult> => {
    const previousClient = adapter.client!
    const activeSessions = Object.keys(adapter.sessions ?? {}).length
    adapter.client = undefined
    try {
      await adapter.connect!({ hotReload: true })
      try {
        previousClient.close?.()
      } catch {
        // Closing an already-broken handle must not mask the newly established client.
      }
      const clientReplaced = Boolean(adapter.client && adapter.client !== previousClient)
      const previousClosed = Boolean(previousClient.closed)
      const result: EvictionResult = {
        evicted: clientReplaced,
        reason,
        target,
        previousClosed,
        clientReplaced,
        activeSessions,
      }
      logHiy78Alert(
        payload.logger,
        'warn',
        'HIY78_CONNECTION_EVICTED',
        { ...result },
        `Evicted SQLite client and reconnected fresh handle (${reason}).`,
      )
      return result
    } catch (err) {
      try {
        previousClient.close?.()
      } catch {
        // Best-effort close on failed reconnect.
      }
      const message = err instanceof Error ? err.message : String(err)
      logHiy78Alert(
        payload.logger,
        'error',
        'HIY78_CONNECTION_EVICTION_FAILED',
        { reason, target, activeSessions, err },
        `Failed to replace evicted SQLite client during ${reason}: ${message}`,
      )
      throw err
    } finally {
      evictionsInFlight.delete(adapter)
    }
  })()
  evictionsInFlight.set(adapter, promise)
  return promise
}

export class WriteNotOnDiskError extends Error {
  constructor(readonly failures: string[], what: string) {
    super(`${what} reported success, but an independent read-back connection did not find it on disk: ${failures.join('; ')}`)
    this.name = 'WriteNotOnDiskError'
  }
}

export function diskDatabasePath(url = process.env.DATABASE_URL): string {
  if (!url || !url.startsWith('file:')) {
    throw new Error(`HIY-78 on-disk verification only supports a SQLite file database, got DATABASE_URL: ${url ?? '(unset)'}`)
  }
  return url.startsWith('file://') ? fileURLToPath(url) : resolve(url.slice('file:'.length))
}

export function adapterDatabasePath(db: unknown): string {
  const url = (db as SqliteAdapterInternals | undefined)?.clientConfig?.url
  return diskDatabasePath(url ?? process.env.DATABASE_URL)
}

// 一条核验：返回 null 表示通过，返回字符串表示失败原因。
export type DiskCheck = (db: DiskReader) => Promise<string | null> | string | null

export interface VerifyOnDiskOptions {
  dbPath?: string
  logger?: Payload['logger']
  target?: string
}

// 用一条全新的独立只读 @libsql/client 连接做读回核验；任何一项不通过都输出结构化告警并如实抛错（fail-closed）。
export async function verifyOnDisk(what: string, checks: DiskCheck[], options: VerifyOnDiskOptions = {}): Promise<void> {
  const dbPath = options.dbPath ?? diskDatabasePath()
  const createClient = getLibsqlCreateClient()
  const client = createClient({ url: pathToFileURL(dbPath).href })
  try {
    await client.execute('PRAGMA busy_timeout = 5000')
    await client.execute('PRAGMA query_only = ON')
    const reader: DiskReader = {
      async get<T extends Record<string, unknown>>(sql: string, args: unknown[] = []): Promise<T | undefined> {
        const res = await client.execute({ sql, args })
        return res.rows[0] as T | undefined
      },
      async all<T extends Record<string, unknown>>(sql: string, args: unknown[] = []): Promise<T[]> {
        const res = await client.execute({ sql, args })
        return res.rows as T[]
      },
    }
    const failures: string[] = []
    for (const check of checks) {
      let result: string | null = null
      try {
        result = await check(reader)
      } catch (err) {
        result = `check threw: ${err instanceof Error ? err.message : String(err)}`
      }
      if (result) failures.push(result)
    }
    if (failures.length) {
      logHiy78Alert(
        options.logger,
        'error',
        'HIY78_READBACK_MISMATCH',
        { what, target: options.target, failures },
        `Independent read-back failed for ${what}: ${failures.join('; ')}`,
      )
      throw new WriteNotOnDiskError(failures, what)
    }
  } finally {
    client.close()
  }
}

// 与适配器同一套表名推导（见 publish-one-language.ts 的 sweep）：映射缺失时退回推导名。
export function sqliteTableName(db: unknown, key: string): string {
  const map = (db as { tableNameMap?: Map<string, string> }).tableNameMap
  return map?.get(key) ?? key
}

export const sqliteBaseName = (slug: string): string => slug.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()

export const quoteIdent = (name: string): string => `"${name}"`

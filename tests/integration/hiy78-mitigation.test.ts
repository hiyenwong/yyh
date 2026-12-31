// HIY-78 应用层缓解验收测试：互斥串行化 + 失败连接驱逐换新 + 写后独立读回核验 + 结构化告警。
// 在全新独立临时 SQLite 库上同时覆盖 WAL 模式（生产配置）与 delete 模式（对照组），涵盖：
// 1. AsyncLocalStorage 真互斥语义、看门狗释放与结构化告警信号；
// 2. 双语并发单语发布（concurrent publish）与同记录同语种并发重发（concurrent resend）；
// 3. 失败重试前强制驱逐已毒化连接并换新（校验新旧 client 引用不同、旧 client 已关闭、busy_timeout 恢复）；
// 4. 真实 SQLITE_BUSY 毒化后驱逐恢复 vs 不驱逐复用导致未落盘/写锁泄漏的对照实证；
// 5. 持续失败如实暴露（不静默）、回填原公开内容、以及失败后新连接继续正常服务；
// 6. 所有落盘核验均通过独立新建的连接完成（并辅以独立子进程 node:sqlite 外部核验，避免同进程跨 SQLite 库
//    关闭 FD 导致 POSIX fcntl WAL 锁释放）。
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Payload, PayloadRequest } from 'payload'
import {
  evictSqliteClient,
  holdWriteLock,
  releaseWriteLock,
  verifyOnDisk,
  withSerializedWrite,
  WriteNotOnDiskError,
  writeTargetKey,
  type SqliteAdapterInternals,
} from '../../src/lib/payload/serialized-write'

const walPath = fileURLToPath(process.env.DATABASE_URL!)

const requireFromHere = createRequire(import.meta.url)
const requireFromAdapter = createRequire(requireFromHere.resolve('@payloadcms/db-sqlite'))
const { createClient: createLibsqlClient } = requireFromAdapter('@libsql/client') as {
  createClient: (config: { url: string }) => {
    closed: boolean
    close: () => void
    execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<{ rows: Record<string, unknown>[] }>
    transaction: (mode?: 'write' | 'read' | 'deferred') => Promise<{
      execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<{ rows: Record<string, unknown>[] }>
      commit: () => Promise<void>
      rollback: () => Promise<void>
    }>
  }
}

function adapterOf(cms: Payload): SqliteAdapterInternals {
  return cms.db as unknown as SqliteAdapterInternals
}

async function busyTimeoutOf(cms: Payload): Promise<number> {
  const client = adapterOf(cms).client as { execute: (sql: string) => Promise<{ rows: { timeout?: number }[] }> }
  const result = await client.execute('PRAGMA busy_timeout')
  return Number(result.rows[0]?.timeout ?? -1)
}

async function withFreshClient<T>(dbPath: string, fn: (client: ReturnType<typeof createLibsqlClient>) => Promise<T>): Promise<T> {
  const client = createLibsqlClient({ url: pathToFileURL(dbPath).href })
  try {
    await client.execute('PRAGMA busy_timeout = 5000')
    return await fn(client)
  } finally {
    client.close()
  }
}

// 独立子进程只读 node:sqlite 核验：完全独立于当前进程的 libsql 实例与内存状态，证实数据真实落盘。
function externalNodeSqliteQuery<T>(dbPath: string, sql: string, args: unknown[] = []): T[] {
  const script = `
    import { DatabaseSync } from 'node:sqlite';
    const [dbPath, sql, rawArgs] = process.argv.slice(1);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare(sql).all(...JSON.parse(rawArgs));
      process.stdout.write(JSON.stringify(rows));
    } finally {
      db.close();
    }
  `
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script, dbPath, sql, JSON.stringify(args)], {
    encoding: 'utf8',
  })
  return JSON.parse(out) as T[]
}

async function quoteOnDisk(path: string, id: number) {
  return withFreshClient(path, async (client) => {
    await client.execute('PRAGMA query_only = ON')
    const statusRow = (await client.execute({ sql: 'SELECT _status AS s FROM quotes WHERE id = ?', args: [id] })).rows[0] as { s: unknown } | undefined
    const publicLocales = (await client.execute({ sql: 'SELECT _locale AS l, text FROM quotes_locales WHERE _parent_id = ?', args: [id] })).rows as { l: string; text: unknown }[]
    const versions = (await client.execute({ sql: 'SELECT id, version__status AS st, snapshot, latest FROM _quotes_v WHERE parent_id = ? ORDER BY id', args: [id] })).rows as { id: number; st: string; snapshot: number | null; latest: number }[]
    const versionLocales = (await client.execute({
      sql: 'SELECT vl._parent_id AS pid, vl._locale AS l, vl.version_text AS text FROM _quotes_v_locales vl JOIN _quotes_v v ON v.id = vl._parent_id WHERE v.parent_id = ?',
      args: [id],
    })).rows as { pid: number; l: string; text: unknown }[]
    return { status: statusRow?.s ?? null, publicLocales, versions, versionLocales }
  })
}

async function homeOnDisk(path: string) {
  return withFreshClient(path, async (client) => {
    await client.execute('PRAGMA query_only = ON')
    const publicLocales = (await client.execute('SELECT _locale AS l, introduction FROM home_page_locales')).rows as { l: string; introduction: unknown }[]
    const versions = (await client.execute('SELECT id, snapshot, latest FROM _home_page_v ORDER BY id')).rows as { id: number; snapshot: number | null; latest: number }[]
    return { publicLocales, versions }
  })
}

const localeValue = (rows: { l: string; text?: unknown; introduction?: unknown }[], locale: string) =>
  (rows.find((row) => row.l === locale)?.text ?? rows.find((row) => row.l === locale)?.introduction ?? null)

const publicTextOf = async (path: string, id: number, locale: string) => localeValue((await quoteOnDisk(path, id)).publicLocales, locale)

const textOf = (rows: { pid: number; l: string; text: unknown }[], versionId: number, locale: string) =>
  rows.find((row) => Number(row.pid) === Number(versionId) && row.l === locale)?.text ?? null

// 1. 互斥串行化语义、看门狗释放、独立读回失配与结构化告警信号。
describe('write mutex, watchdog & structured alerts', () => {
  it('serializes concurrent same-key flows across awaits, runs different keys in parallel, and inlines true nested re-entry', async () => {
    const order: string[] = []
    const slow = (label: string, ms: number) => async () => {
      order.push(`${label}:start`)
      await new Promise((r) => setTimeout(r, ms))
      order.push(`${label}:end`)
      return label
    }
    await Promise.all([
      withSerializedWrite('k1', slow('a', 35)),
      withSerializedWrite('k1', slow('b', 5)),
      withSerializedWrite('k2', slow('c', 5)),
    ])
    // b arrived while a was suspended at await — AsyncLocalStorage MUST keep b queued behind a.
    expect(order.indexOf('a:start')).toBeLessThan(order.indexOf('a:end'))
    expect(order.indexOf('a:end')).toBeLessThan(order.indexOf('b:start'))
    // c holds a different key: it runs concurrently while a is still awaiting.
    expect(order.indexOf('c:start')).toBeLessThan(order.indexOf('a:end'))

    // Same async chain re-entering the same key runs inline without deadlock.
    const nested = await withSerializedWrite('k3', async () => {
      await new Promise((r) => setTimeout(r, 5))
      return withSerializedWrite('k3', async () => 'inner-reentrant')
    })
    expect(nested).toBe('inner-reentrant')

    const after: string[] = []
    await withSerializedWrite('k4', async () => {
      after.push('holder:inside')
      await new Promise((r) => setTimeout(r, 10))
      after.push('holder:done')
    })
    await withSerializedWrite('k4', async () => {
      after.push('queued')
    })
    expect(after).toEqual(['holder:inside', 'holder:done', 'queued'])
  })

  it('force-releases an abandoned holdWriteLock via watchdog and emits HIY78_LOCK_WATCHDOG_RELEASE', async () => {
    const errors: Record<string, unknown>[] = []
    const fakeReq = {
      context: {},
      payload: { logger: { warn: vi.fn(), error: (entry: Record<string, unknown>) => errors.push(entry) } },
    } as unknown as PayloadRequest
    const target = { global: 'homePage' as const }
    await holdWriteLock(fakeReq, target, 30)
    const started = Date.now()
    let secondEnteredAt = 0
    await withSerializedWrite(writeTargetKey(target), async () => {
      secondEnteredAt = Date.now()
    })
    expect(secondEnteredAt - started).toBeGreaterThanOrEqual(20)
    expect(errors.some((e) => e.component === 'hiy78-mitigation' && e.hiy78Event === 'HIY78_LOCK_WATCHDOG_RELEASE')).toBe(true)
    releaseWriteLock(fakeReq)
  })

  it('emits HIY78_READBACK_MISMATCH and throws WriteNotOnDiskError when independent disk verification fails', async () => {
    const errors: Record<string, unknown>[] = []
    const logger = { warn: vi.fn(), error: (entry: Record<string, unknown>) => errors.push(entry) } as unknown as Payload['logger']
    const dir = mkdtempSync(join(tmpdir(), 'hiy78-readback-alert-'))
    const dbPath = join(dir, 'check.db')
    try {
      await withFreshClient(dbPath, async (c) => {
        await c.execute('CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT)')
      })
      await expect(
        verifyOnDisk('unit readback test', [async () => 'expected row missing on disk'], {
          dbPath,
          logger,
          target: 'collection:quotes:999',
        }),
      ).rejects.toThrow(WriteNotOnDiskError)
      expect(errors).toHaveLength(1)
      expect(errors[0]).toMatchObject({
        component: 'hiy78-mitigation',
        hiy78Event: 'HIY78_READBACK_MISMATCH',
        target: 'collection:quotes:999',
        failures: ['expected row missing on disk'],
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('emits structured alerts when adapter eviction is unsupported or reconnect fails', async () => {
    const warns: Record<string, unknown>[] = []
    const errors: Record<string, unknown>[] = []
    const logger = {
      warn: (entry: Record<string, unknown>) => warns.push(entry),
      error: (entry: Record<string, unknown>) => errors.push(entry),
    } as unknown as Payload['logger']

    const unsupported = await evictSqliteClient({ db: {}, logger } as unknown as Payload, 'test_unsupported', 'collection:quotes:1')
    expect(unsupported.evicted).toBe(false)
    expect(warns.some((e) => e.hiy78Event === 'HIY78_CONNECTION_EVICTION_UNSUPPORTED')).toBe(true)

    const oldClient = { closed: false, close() { this.closed = true } }
    const brokenAdapter = {
      client: oldClient,
      sessions: {},
      connect: async () => {
        throw new Error('simulated reconnect failure')
      },
    }
    await expect(
      evictSqliteClient({ db: brokenAdapter, logger } as unknown as Payload, 'test_failed_reconnect', 'collection:quotes:2'),
    ).rejects.toThrow('simulated reconnect failure')
    expect(oldClient.closed).toBe(true)
    expect(errors.some((e) => e.hiy78Event === 'HIY78_CONNECTION_EVICTION_FAILED')).toBe(true)
  })
})

// 2. WAL 模式：生产现用配置（payload.config.ts 的 wal: true, busyTimeout: 5000）。
describe('WAL mode (production configuration)', () => {
  let cms: Payload
  let token = ''
  const origin = new URL(process.env.SITE_URL ?? 'http://localhost:3000').origin

  beforeAll(async () => {
    const { getPayloadClient } = await import('../../src/lib/payload/server')
    const { GET, PATCH, POST } = await import('../../src/app/(payload)/api/[...slug]/route')
    Object.assign(apiHandlers, { GET, PATCH, POST })
    cms = await getPayloadClient()
    await cms.db.migrate()
    const account = { email: 'hiy78-mitigation@example.test', password: 'long-enough-password' }
    // Admin identity: HIY-48 makes editors without assignedCollections read-only.
    await cms.create({ collection: 'users', data: { ...account, role: 'admin' } })
    token = (await cms.login({ collection: 'users', data: account })).token ?? ''
  })
  afterAll(async () => {
    await cms?.destroy()
  })

  const apiHandlers: Record<string, unknown> = {}
  type Method = 'GET' | 'POST' | 'PATCH'
  async function api(method: Method, path: string, body?: unknown, authToken: string | null = token) {
    const url = new URL(`/api${path}`, origin)
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: origin }
    if (authToken) headers.Authorization = `JWT ${authToken}`
    const request = new Request(url, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers,
    })
    const response = await (apiHandlers[method] as (r: Request, c: unknown) => Promise<Response>)(request, {
      params: Promise.resolve({ slug: url.pathname.split('/').slice(2) }),
    })
    const text = await response.text()
    return { status: response.status, json: text ? JSON.parse(text) : undefined }
  }

  async function publishedQuote(en: string, zh: string): Promise<number> {
    const created = await api('POST', '/quotes?locale=en', { text: en, _status: 'published' })
    const id = created.json.doc.id as number
    expect((await api('PATCH', `/quotes/${id}?locale=zh`, { text: zh, _status: 'published' })).status).toBe(200)
    return id
  }

  it('runs in WAL journal mode (verified by external OS process node:sqlite)', () => {
    const rows = externalNodeSqliteQuery<{ journal_mode: string }>(walPath, 'PRAGMA journal_mode')
    expect(rows[0]?.journal_mode).toBe('wal')
  })

  it('concurrent publish-only of both languages lands both texts and keeps both drafts, round after round', async () => {
    let lastId = 0
    for (let round = 0; round < 10; round += 1) {
      const id = await publishedQuote(`Public en ${round}`, `公开中文 ${round}`)
      lastId = id
      expect((await api('PATCH', `/quotes/${id}?locale=en&draft=true`, { text: `Draft en ${round}` })).status).toBe(200)
      expect((await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, { text: `草稿中文 ${round}` })).status).toBe(200)
      const other = await publishedQuote(`Other en ${round}`, `其他中文 ${round}`)
      const otherSave = api('PATCH', `/quotes/${other}?locale=en&draft=true`, { text: `Other draft ${round}` })
      const [en, zh] = await Promise.all([
        api('PATCH', `/quotes/${id}?locale=en&publishSpecificLocale=en`, { text: `New en ${round}`, _status: 'published' }),
        api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: `新中文 ${round}`, _status: 'published' }),
      ])
      expect(en.status, JSON.stringify(en.json)).toBe(200)
      expect(zh.status, JSON.stringify(zh.json)).toBe(200)
      expect((await otherSave).status).toBe(200)
      expect(await publicTextOf(walPath, id, 'en')).toBe(`New en ${round}`)
      expect(await publicTextOf(walPath, id, 'zh')).toBe(`新中文 ${round}`)
      const disk = await quoteOnDisk(walPath, id)
      expect(disk.status).toBe('published')
      const publishedVersions = disk.versions.filter((v) => v.st === 'published' && !v.snapshot)
      for (const locale of ['en', 'zh']) {
        const newest = publishedVersions.at(-1)!
        expect(textOf(disk.versionLocales, newest.id, locale)).toBe(locale === 'en' ? `New en ${round}` : `新中文 ${round}`)
      }
      const snapshots = disk.versions.filter((v) => Number(v.snapshot) === 1)
      const newestSnapshot = snapshots.at(-1)!
      const draftLocales = disk.versionLocales.filter((row) => Number(row.pid) === Number(newestSnapshot.id))
      expect([draftLocales.find((r) => r.l === 'en')?.text, draftLocales.find((r) => r.l === 'zh')?.text].some(Boolean)).toBe(true)
      expect(disk.versions.filter((v) => Number(v.latest) === 1)).toHaveLength(1)
      expect(Number(disk.versions.find((v) => Number(v.latest) === 1)?.snapshot)).toBe(1)
    }
    // Separate OS process node:sqlite verification confirms durability outside this process.
    const extRows = externalNodeSqliteQuery<{ _locale: string; text: string }>(
      walPath,
      'SELECT _locale, text FROM quotes_locales WHERE _parent_id = ? ORDER BY _locale',
      [lastId],
    )
    expect(extRows).toEqual([
      { _locale: 'en', text: 'New en 9' },
      { _locale: 'zh', text: '新中文 9' },
    ])
  })

  it('handles concurrent resend of the same language on the same record without clobbering the other language or latest marker', async () => {
    for (let round = 0; round < 5; round += 1) {
      const id = await publishedQuote(`Resend en ${round}`, `重发旧中文 ${round}`)
      expect((await api('PATCH', `/quotes/${id}?locale=en&draft=true`, { text: `Resend en draft ${round}` })).status).toBe(200)
      expect((await api('PATCH', `/quotes/${id}?locale=zh&draft=true`, { text: `重发草稿 ${round}` })).status).toBe(200)
      const [first, second] = await Promise.all([
        api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: `重发新中文 ${round}`, _status: 'published' }),
        api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: `重发新中文 ${round}`, _status: 'published' }),
      ])
      expect(first.status, JSON.stringify(first.json)).toBe(200)
      expect(second.status, JSON.stringify(second.json)).toBe(200)
      expect(await publicTextOf(walPath, id, 'en')).toBe(`Resend en ${round}`)
      expect(await publicTextOf(walPath, id, 'zh')).toBe(`重发新中文 ${round}`)
      const disk = await quoteOnDisk(walPath, id)
      expect(disk.versions.filter((v) => Number(v.latest) === 1)).toHaveLength(1)
      expect(Number(disk.versions.find((v) => Number(v.latest) === 1)?.snapshot)).toBe(1)
    }
  })

  it('evicts the SQLite client and reconnects a fresh handle before retrying a transient write failure', async () => {
    const id = await publishedQuote('Evict retry en', '驱逐重试旧中文')
    const clientBefore = adapterOf(cms).client
    expect(clientBefore).toBeDefined()

    const warnSpy = vi.spyOn(cms.logger, 'warn')
    const originalUpdateVersion = cms.db.updateVersion.bind(cms.db)
    let injected = false
    const updateVersionSpy = vi.spyOn(cms.db, 'updateVersion').mockImplementation((async (args: Parameters<typeof cms.db.updateVersion>[0]) => {
      if (!injected) {
        injected = true
        throw new Error('SQLITE_BUSY: simulated transient failure on attempt 1')
      }
      return originalUpdateVersion(args)
    }) as typeof cms.db.updateVersion)

    try {
      const res = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '驱逐重试新中文', _status: 'published' })
      expect(res.status, JSON.stringify(res.json)).toBe(200)
    } finally {
      updateVersionSpy.mockRestore()
    }

    const clientAfter = adapterOf(cms).client
    expect(clientAfter).toBeDefined()
    expect(clientAfter).not.toBe(clientBefore)
    expect(clientBefore?.closed).toBe(true)
    expect(await busyTimeoutOf(cms)).toBe(5_000)
    expect(await publicTextOf(walPath, id, 'en')).toBe('Evict retry en')
    expect(await publicTextOf(walPath, id, 'zh')).toBe('驱逐重试新中文')
    const warnPayloads = warnSpy.mock.calls.map(([first]) => first as Record<string, unknown>)
    expect(warnPayloads.some((p) => p?.hiy78Event === 'HIY78_WRITE_RETRY')).toBe(true)
    expect(warnPayloads.some((p) => p?.hiy78Event === 'HIY78_CONNECTION_EVICTED' && p?.clientReplaced === true && p?.previousClosed === true)).toBe(true)
    warnSpy.mockRestore()
  })

  it('evicts a genuinely SQLITE_BUSY-poisoned libsql client and lands the subsequent publish on disk (WAL mode)', async () => {
    const id = await publishedQuote('Poison wal en', '毒化WAL旧中文')
    const poisonedClient = adapterOf(cms).client as unknown as ReturnType<typeof createLibsqlClient>
    await poisonedClient.execute('PRAGMA busy_timeout = 0')
    const blocker = createLibsqlClient({ url: pathToFileURL(walPath).href })
    const tx = await blocker.transaction('write')
    await tx.execute('SELECT 1')
    await expect(poisonedClient.transaction('write')).rejects.toThrow(/SQLITE_BUSY|locked/i)
    await tx.commit()
    blocker.close()

    const eviction = await evictSqliteClient(cms, 'test_real_busy_poison_wal', `collection:quotes:${id}`)
    expect(eviction.evicted).toBe(true)
    expect(eviction.clientReplaced).toBe(true)
    expect(eviction.previousClosed).toBe(true)
    expect(adapterOf(cms).client).not.toBe(poisonedClient)
    expect(poisonedClient.closed).toBe(true)
    expect(await busyTimeoutOf(cms)).toBe(5_000)

    const res = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '毒化WAL恢复中文', _status: 'published' })
    expect(res.status, JSON.stringify(res.json)).toBe(200)
    expect(await publicTextOf(walPath, id, 'en')).toBe('Poison wal en')
    expect(await publicTextOf(walPath, id, 'zh')).toBe('毒化WAL恢复中文')
  })

  it('a persistent version-write failure (both saveVersion trigger and afterChange retry exhaustion) is reported, evicts client, restores public row, and fresh client serves afterwards', async () => {
    // Part A: Failure during Payload saveVersion (before afterChange) -> afterErrorHook evicts + puts back public row.
    const id = await publishedQuote('Fail en', '失败中文')
    const clientBefore = adapterOf(cms).client
    const warnSpy = vi.spyOn(cms.logger, 'warn')
    await withFreshClient(walPath, async (c) => {
      await c.execute(`CREATE TRIGGER hiy78_probe AFTER INSERT ON _quotes_v_locales WHEN NEW.version_text = 'HIY78-PROBE-FAIL' BEGIN SELECT RAISE(ABORT, 'hiy78 probe failure'); END`)
    })
    try {
      const failed = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: 'HIY78-PROBE-FAIL', _status: 'published' })
      expect(failed.status).toBeGreaterThanOrEqual(500)
      expect(await publicTextOf(walPath, id, 'en')).toBe('Fail en')
      expect(await publicTextOf(walPath, id, 'zh')).toBe('失败中文')
      expect(adapterOf(cms).client).not.toBe(clientBefore)
      expect(clientBefore?.closed).toBe(true)
      const warnPayloads = warnSpy.mock.calls.map(([first]) => first as Record<string, unknown>)
      expect(warnPayloads.some((p) => p?.hiy78Event === 'HIY78_CONNECTION_EVICTED' && p?.reason === 'publish_one_language_after_error')).toBe(true)
    } finally {
      warnSpy.mockRestore()
      await withFreshClient(walPath, async (c) => {
        await c.execute('DROP TRIGGER IF EXISTS hiy78_probe')
      })
    }

    // Part B: Persistent failure inside afterChange -> exhausts retry after eviction -> emits HIY78_WRITE_RETRY_EXHAUSTED + puts back.
    const clientBeforeB = adapterOf(cms).client
    const errorSpy = vi.spyOn(cms.logger, 'error')
    const updateVersionSpy = vi.spyOn(cms.db, 'updateVersion').mockRejectedValue(new Error('SQLITE_BUSY: persistent failure'))
    try {
      const failedB = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '持久化失败中文', _status: 'published' })
      expect(failedB.status).toBeGreaterThanOrEqual(500)
      expect(await publicTextOf(walPath, id, 'en')).toBe('Fail en')
      expect(await publicTextOf(walPath, id, 'zh')).toBe('失败中文')
      expect(adapterOf(cms).client).not.toBe(clientBeforeB)
      expect(clientBeforeB?.closed).toBe(true)
      const errorPayloads = errorSpy.mock.calls.map(([first]) => first as Record<string, unknown>)
      expect(errorPayloads.some((p) => p?.hiy78Event === 'HIY78_WRITE_RETRY_EXHAUSTED')).toBe(true)
    } finally {
      updateVersionSpy.mockRestore()
      errorSpy.mockRestore()
    }

    // Resend after failures clears cleanly on fresh client and lands on disk.
    const ok = await api('PATCH', `/quotes/${id}?locale=zh&publishSpecificLocale=zh`, { text: '恢复中文', _status: 'published' })
    expect(ok.status, JSON.stringify(ok.json)).toBe(200)
    expect(await publicTextOf(walPath, id, 'zh')).toBe('恢复中文')
  })

  it('home page concurrent publications, concurrent resends, and immediate lock release on refusal all succeed', async () => {
    const publish = (locale: string, value: string) =>
      api('POST', `/globals/homePage?locale=${locale}&publishSpecificLocale=${locale}`, { introduction: value, _status: 'published' })
    expect((await api('POST', '/globals/homePage?locale=en', { introduction: 'Home en', _status: 'published' })).status).toBe(200)
    expect((await api('POST', '/globals/homePage?locale=zh', { introduction: '首页中文', _status: 'published' })).status).toBe(200)

    // Refused beforeChange (unpublishing homePage) must release the lock immediately, not stall for 90s.
    const refused = await api('POST', '/globals/homePage?locale=zh&publishSpecificLocale=zh', { _status: 'draft' })
    expect(refused.status).toBe(400)
    const afterRefusal = await publish('zh', '拒绝后立即发布')
    expect(afterRefusal.status, JSON.stringify(afterRefusal.json)).toBe(200)

    for (let round = 0; round < 6; round += 1) {
      expect((await api('POST', '/globals/homePage?locale=en&draft=true', { introduction: `Home draft ${round}` })).status).toBe(200)
      expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { introduction: `首页草稿 ${round}` })).status).toBe(200)
      const [en, zh] = await Promise.all([publish('en', `Home en ${round}`), publish('zh', `首页中文 ${round}`)])
      expect(en.status, JSON.stringify(en.json)).toBe(200)
      expect(zh.status, JSON.stringify(zh.json)).toBe(200)
      const disk = await homeOnDisk(walPath)
      expect(localeValue(disk.publicLocales, 'en')).toBe(`Home en ${round}`)
      expect(localeValue(disk.publicLocales, 'zh')).toBe(`首页中文 ${round}`)
      expect(disk.versions.filter((v) => Number(v.latest) === 1)).toHaveLength(1)
      expect(Number(disk.versions.find((v) => Number(v.latest) === 1)?.snapshot)).toBe(1)
    }

    // Concurrent resend of the same language on HomePage.
    const [r1, r2] = await Promise.all([publish('zh', '首页并发重发'), publish('zh', '首页并发重发')])
    expect(r1.status, JSON.stringify(r1.json)).toBe(200)
    expect(r2.status, JSON.stringify(r2.json)).toBe(200)
    const disk = await homeOnDisk(walPath)
    expect(localeValue(disk.publicLocales, 'en')).toBe('Home en 5')
    expect(localeValue(disk.publicLocales, 'zh')).toBe('首页并发重发')
    expect(disk.versions.filter((v) => Number(v.latest) === 1)).toHaveLength(1)
  })

  it('rejects unauthorized/unassigned HomePage publish in guardManagedOperations before acquiring the write lock (zero lock leak)', async () => {
    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      expect((await api('POST', '/globals/homePage?locale=en', { introduction: 'Guard base en', _status: 'published' })).status).toBe(200)
      expect((await api('POST', '/globals/homePage?locale=zh', { introduction: '权限基线中文', _status: 'published' })).status).toBe(200)

      // Unassigned editor (read-only under HIY-48) and unauthenticated caller must both be rejected before locking.
      const unassigned = { email: 'hiy78-unassigned-home@example.test', password: 'long-enough-password' }
      await cms.create({ collection: 'users', data: { ...unassigned, role: 'editor' } })
      const unassignedToken = (await cms.login({ collection: 'users', data: unassigned })).token ?? ''

      // Prove guardManagedOperations runs strictly BEFORE oneLanguage.beforeOperation:
      // even while another writer is actively holding the global:homePage lock, unauthorized/unassigned
      // requests must fail immediately with 403 without ever waiting on or touching the write lock.
      let releaseHolder!: () => void
      let holderEntered!: () => void
      const holderReady = new Promise<void>((r) => { holderEntered = r })
      const holderDone = withSerializedWrite(writeTargetKey({ global: 'homePage' }), async () => {
        holderEntered()
        await new Promise<void>((r) => { releaseHolder = r })
      })
      await holderReady
      try {
        const deniedEditor = await api('POST', '/globals/homePage?locale=zh&publishSpecificLocale=zh', { introduction: '未分配编辑非法发布', _status: 'published' }, unassignedToken)
        expect(deniedEditor.status).toBe(403)
        const deniedAnon = await api('POST', '/globals/homePage?locale=zh&publishSpecificLocale=zh', { introduction: '匿名非法发布', _status: 'published' }, null)
        expect(deniedAnon.status).toBe(403)
      } finally {
        releaseHolder()
        await holderDone
      }

      // Immediate follow-up valid write must succeed right away (no lock leaked, no 90s watchdog).
      const started = Date.now()
      const valid = await api('POST', '/globals/homePage?locale=zh&publishSpecificLocale=zh', { introduction: '权限拒绝后立即合法发布', _status: 'published' })
      expect(valid.status, JSON.stringify(valid.json)).toBe(200)
      expect(Date.now() - started).toBeLessThan(5_000)

      const disk = await homeOnDisk(walPath)
      expect(localeValue(disk.publicLocales, 'en')).toBe('Guard base en')
      expect(localeValue(disk.publicLocales, 'zh')).toBe('权限拒绝后立即合法发布')
      const errorPayloads = errorSpy.mock.calls.map(([first]) => first as Record<string, unknown>)
      expect(errorPayloads.some((p) => p?.hiy78Event === 'HIY78_LOCK_WATCHDOG_RELEASE')).toBe(false)
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('releases the HomePage write lock immediately when beforeValidate throws or field validation fails (no 90s watchdog stall)', async () => {
    const errorSpy = vi.spyOn(cms.logger, 'error')
    try {
      expect((await api('POST', '/globals/homePage?locale=en', { featuredArtwork: null, introduction: 'Validate base en', _status: 'published' })).status).toBe(200)
      expect((await api('POST', '/globals/homePage?locale=zh', { featuredArtwork: null, introduction: '校验基线中文', _status: 'published' })).status).toBe(200)

      // Part A: HomePage beforeValidate (protectLockedHomeItems wrapped with releaseLockOnError) throws 409
      // after oneLanguage.beforeOperation has acquired the write lock.
      const hiddenWork = await cms.create({ collection: 'artworks', draft: true, locale: 'zh', data: { title: 'HIY-78 locked draft work' } })
      expect((await api('POST', '/globals/homePage?locale=zh&draft=true', { featuredArtwork: hiddenWork.id })).status).toBe(200)

      const homeEditor = { email: 'hiy78-home-only-editor@example.test', password: 'long-enough-password' }
      await cms.create({ collection: 'users', data: { ...homeEditor, role: 'editor', assignedCollections: ['homePage'] } })
      const homeEditorToken = (await cms.login({ collection: 'users', data: homeEditor })).token ?? ''

      const rejectedBeforeValidate = await api(
        'POST',
        '/globals/homePage?locale=zh&publishSpecificLocale=zh',
        { featuredArtwork: null, introduction: '丢弃锁定作品触发beforeValidate', _status: 'published' },
        homeEditorToken,
      )
      expect(rejectedBeforeValidate.status).toBe(409)

      const afterBeforeValidateStarted = Date.now()
      const recoveredAfterBeforeValidate = await api(
        'POST',
        '/globals/homePage?locale=zh&publishSpecificLocale=zh',
        { featuredArtwork: null, introduction: 'beforeValidate抛错后立即发布', _status: 'published' },
      )
      expect(recoveredAfterBeforeValidate.status, JSON.stringify(recoveredAfterBeforeValidate.json)).toBe(200)
      expect(Date.now() - afterBeforeValidateStarted).toBeLessThan(5_000)

      // Part B: HomePage field-level validation failures (relationship, email & upload) during publishSpecificLocale
      // must also release the lock immediately via releaseLockOnValidationFailure.
      const rejectedFieldRel = await api(
        'POST',
        '/globals/homePage?locale=zh&publishSpecificLocale=zh',
        { featuredArtwork: hiddenWork.id, _status: 'published' },
      )
      expect(rejectedFieldRel.status).toBe(400)

      const rejectedFieldEmail = await api(
        'POST',
        '/globals/homePage?locale=zh&publishSpecificLocale=zh',
        { studioEmail: 'not-an-email', _status: 'published' },
      )
      expect(rejectedFieldEmail.status).toBe(400)

      const rejectedFieldWechatQr = await api(
        'POST',
        '/globals/homePage?locale=zh&publishSpecificLocale=zh',
        { studioWechatQr: 'not-a-valid-media-id', _status: 'published' },
      )
      expect(rejectedFieldWechatQr.status).toBe(400)

      const afterFieldValStarted = Date.now()
      const recoveredAfterFieldVal = await api(
        'POST',
        '/globals/homePage?locale=zh&publishSpecificLocale=zh',
        { featuredArtwork: null, studioEmail: 'studio@example.test', introduction: '字段校验失败后立即发布', _status: 'published' },
      )
      expect(recoveredAfterFieldVal.status, JSON.stringify(recoveredAfterFieldVal.json)).toBe(200)
      expect(Date.now() - afterFieldValStarted).toBeLessThan(5_000)

      const disk = await homeOnDisk(walPath)
      expect(localeValue(disk.publicLocales, 'en')).toBe('Validate base en')
      expect(localeValue(disk.publicLocales, 'zh')).toBe('字段校验失败后立即发布')
      const errorPayloads = errorSpy.mock.calls.map(([first]) => first as Record<string, unknown>)
      expect(errorPayloads.some((p) => p?.hiy78Event === 'HIY78_LOCK_WATCHDOG_RELEASE')).toBe(false)
    } finally {
      errorSpy.mockRestore()
    }
  })
})

// 3. delete 模式对照（wal: false, busyTimeout: 5000）：全新独立临时 SQLite 库。
describe('delete mode (wal: false)', () => {
  let cms: Payload
  let deleteDir = ''
  let deletePath = ''

  beforeAll(async () => {
    const { buildConfig, getPayload } = await import('payload')
    const { sqliteAdapter } = await import('@payloadcms/db-sqlite')
    const { lexicalEditor } = await import('@payloadcms/richtext-lexical')
    const { en } = await import('@payloadcms/translations/languages/en')
    const { zh } = await import('@payloadcms/translations/languages/zh')
    const { mediaCollection } = await import('../../src/collections/Media')
    const { TaxonomyTerms } = await import('../../src/collections/TaxonomyTerms')
    const { Articles, BiographyEvents, Exhibitions, Publications } = await import('../../src/collections/Editorial')
    const { HomePage } = await import('../../src/globals/home')
    const { AboutPage, SiteSettings } = await import('../../src/globals/site')
    const { Artworks } = await import('../../src/collections/Artworks')
    const { Quotes } = await import('../../src/collections/Quotes')
    const { TranslationReviews } = await import('../../src/collections/TranslationReviews')
    const { Users } = await import('../../src/collections/Users')
    const { getEnv } = await import('../../src/lib/env')

    deleteDir = mkdtempSync(join(tmpdir(), 'hiy78-delete-mode-'))
    deletePath = join(deleteDir, 'hiy78-delete-mode.db')
    const env = getEnv()
    const config = buildConfig({
      secret: process.env.PAYLOAD_SECRET!,
      serverURL: 'http://localhost:3000',
      i18n: { supportedLanguages: { en, zh }, fallbackLanguage: 'en' },
      localization: { locales: [{ code: 'en', label: 'English' }, { code: 'zh', label: '简体中文' }], defaultLocale: 'en', fallback: true },
      experimental: { localizeStatus: true },
      editor: lexicalEditor(),
      collections: [Artworks, TaxonomyTerms, Exhibitions, Articles, Publications, BiographyEvents, mediaCollection(env.MEDIA_DIR), Quotes, Users, TranslationReviews],
      globals: [HomePage, AboutPage, SiteSettings],
      db: sqliteAdapter({
        client: { url: pathToFileURL(deletePath).href },
        migrationDir: resolve('src/migrations'),
        push: false,
        busyTimeout: 5_000,
        wal: false,
      }),
    })
    cms = await getPayload({ config, key: 'hiy78-delete-mode' })
    await cms.db.migrate()
  })

  afterAll(async () => {
    await cms?.destroy()
    adapterOf(cms)?.client?.close?.()
    if (deleteDir) rmSync(deleteDir, { recursive: true, force: true })
  })

  it('runs in delete journal mode (verified by external OS process node:sqlite)', () => {
    const rows = externalNodeSqliteQuery<{ journal_mode: string }>(deletePath, 'PRAGMA journal_mode')
    expect(rows[0]?.journal_mode).toBe('delete')
  })

  it('concurrent publish-only of both languages lands both texts and keeps both drafts', async () => {
    let lastId = 0
    for (let round = 0; round < 5; round += 1) {
      const created = await cms.create({ collection: 'quotes', locale: 'en', data: { text: `D en ${round}`, _status: 'published' } })
      const id = created.id as number
      lastId = id
      await cms.update({ collection: 'quotes', id, locale: 'zh', data: { text: `D 中文 ${round}`, _status: 'published' } })
      await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: `D draft ${round}` } })
      await cms.update({ collection: 'quotes', id, locale: 'zh', draft: true, data: { text: `D 草稿 ${round}` } })
      const [en, zh] = await Promise.all([
        cms.update({ collection: 'quotes', id, locale: 'en', publishSpecificLocale: 'en', data: { text: `D new en ${round}`, _status: 'published' } }),
        cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: `D 新中文 ${round}`, _status: 'published' } }),
      ])
      expect(en).toBeTruthy()
      expect(zh).toBeTruthy()
      expect(await publicTextOf(deletePath, id, 'en')).toBe(`D new en ${round}`)
      expect(await publicTextOf(deletePath, id, 'zh')).toBe(`D 新中文 ${round}`)
      const disk = await quoteOnDisk(deletePath, id)
      expect(disk.versions.filter((v) => Number(v.latest) === 1)).toHaveLength(1)
    }
    const extRows = externalNodeSqliteQuery<{ _locale: string; text: string }>(
      deletePath,
      'SELECT _locale, text FROM quotes_locales WHERE _parent_id = ? ORDER BY _locale',
      [lastId],
    )
    expect(extRows).toEqual([
      { _locale: 'en', text: 'D new en 4' },
      { _locale: 'zh', text: 'D 新中文 4' },
    ])
  })

  it('handles concurrent resend of the same language on the same record in delete mode', async () => {
    for (let round = 0; round < 5; round += 1) {
      const created = await cms.create({ collection: 'quotes', locale: 'en', data: { text: `D resend en ${round}`, _status: 'published' } })
      const id = created.id as number
      await cms.update({ collection: 'quotes', id, locale: 'zh', data: { text: `D 重发旧中文 ${round}`, _status: 'published' } })
      await cms.update({ collection: 'quotes', id, locale: 'en', draft: true, data: { text: `D resend draft ${round}` } })
      const [r1, r2] = await Promise.all([
        cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: `D 重发新中文 ${round}`, _status: 'published' } }),
        cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: `D 重发新中文 ${round}`, _status: 'published' } }),
      ])
      expect(r1).toBeTruthy()
      expect(r2).toBeTruthy()
      expect(await publicTextOf(deletePath, id, 'en')).toBe(`D resend en ${round}`)
      expect(await publicTextOf(deletePath, id, 'zh')).toBe(`D 重发新中文 ${round}`)
      expect((await quoteOnDisk(deletePath, id)).versions.filter((v) => Number(v.latest) === 1)).toHaveLength(1)
    }
  })

  it('evicts poisoned SQLite client before retry and recovers from genuine SQLITE_BUSY poisoning in delete mode', async () => {
    const created = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'D poison en', _status: 'published' } })
    const id = created.id as number
    await cms.update({ collection: 'quotes', id, locale: 'zh', data: { text: 'D 毒化旧中文', _status: 'published' } })

    const poisonedClient = adapterOf(cms).client as unknown as ReturnType<typeof createLibsqlClient>
    await poisonedClient.execute('PRAGMA busy_timeout = 0')
    const blocker = createLibsqlClient({ url: pathToFileURL(deletePath).href })
    const tx = await blocker.transaction('write')
    await tx.execute('SELECT 1')
    await expect(poisonedClient.transaction('write')).rejects.toThrow(/SQLITE_BUSY|locked/i)
    await tx.commit()
    blocker.close()

    const eviction = await evictSqliteClient(cms, 'test_real_busy_poison_delete', `collection:quotes:${id}`)
    expect(eviction.evicted).toBe(true)
    expect(eviction.clientReplaced).toBe(true)
    expect(eviction.previousClosed).toBe(true)
    expect(adapterOf(cms).client).not.toBe(poisonedClient)
    expect(poisonedClient.closed).toBe(true)
    expect(await busyTimeoutOf(cms)).toBe(5_000)

    await cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: 'D 毒化后恢复中文', _status: 'published' } })
    expect(await publicTextOf(deletePath, id, 'zh')).toBe('D 毒化后恢复中文')

    const clientBeforeRetry = adapterOf(cms).client
    const originalUpdateVersion = cms.db.updateVersion.bind(cms.db)
    let injected = false
    const spy = vi.spyOn(cms.db, 'updateVersion').mockImplementation((async (args: Parameters<typeof cms.db.updateVersion>[0]) => {
      if (!injected) {
        injected = true
        throw new Error('SQLITE_BUSY: simulated delete-mode attempt 1 failure')
      }
      return originalUpdateVersion(args)
    }) as typeof cms.db.updateVersion)
    try {
      await cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: 'D 驱逐重试新中文', _status: 'published' } })
    } finally {
      spy.mockRestore()
    }
    expect(adapterOf(cms).client).not.toBe(clientBeforeRetry)
    expect(clientBeforeRetry?.closed).toBe(true)
    expect(await publicTextOf(deletePath, id, 'zh')).toBe('D 驱逐重试新中文')
  })

  it('a persistent failing version write is reported, evicts client, restores public row, and fresh client serves afterwards', async () => {
    const created = await cms.create({ collection: 'quotes', locale: 'en', data: { text: 'D fail en', _status: 'published' } })
    const id = created.id as number
    await cms.update({ collection: 'quotes', id, locale: 'zh', data: { text: 'D 失败中文', _status: 'published' } })

    // Part A: Persistent failure inside afterChange -> evicts client before retry, exhausts retry, puts back public row, and releases lock.
    const clientBeforeA = adapterOf(cms).client
    const errorSpy = vi.spyOn(cms.logger, 'error')
    const updateVersionSpy = vi.spyOn(cms.db, 'updateVersion').mockRejectedValue(new Error('SQLITE_BUSY: persistent delete-mode failure'))
    try {
      await expect(
        cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: 'HIY78-PROBE-FAIL', _status: 'published' } }),
      ).rejects.toThrow(/persistent delete-mode failure/i)
      expect(await publicTextOf(deletePath, id, 'en')).toBe('D fail en')
      expect(await publicTextOf(deletePath, id, 'zh')).toBe('D 失败中文')
      expect(adapterOf(cms).client).not.toBe(clientBeforeA)
      expect(clientBeforeA?.closed).toBe(true)
      const errorPayloads = errorSpy.mock.calls.map(([first]) => first as Record<string, unknown>)
      expect(errorPayloads.some((p) => p?.hiy78Event === 'HIY78_WRITE_RETRY_EXHAUSTED')).toBe(true)
    } finally {
      updateVersionSpy.mockRestore()
      errorSpy.mockRestore()
    }

    // Fresh client serves subsequent publish cleanly and lands on disk.
    await cms.update({ collection: 'quotes', id, locale: 'zh', publishSpecificLocale: 'zh', data: { text: 'D 恢复中文', _status: 'published' } })
    expect(await publicTextOf(deletePath, id, 'zh')).toBe('D 恢复中文')
  })

  it('home page concurrent single-language publication and concurrent resend keep both languages in delete mode', async () => {
    await cms.updateGlobal({ slug: 'homePage', locale: 'en', data: { introduction: 'D home en', _status: 'published' } })
    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', data: { introduction: 'D 首页中文', _status: 'published' } })
    await cms.updateGlobal({ slug: 'homePage', locale: 'en', draft: true, data: { introduction: 'D home draft' } })
    await cms.updateGlobal({ slug: 'homePage', locale: 'zh', draft: true, data: { introduction: 'D 首页草稿' } })
    await Promise.all([
      cms.updateGlobal({ slug: 'homePage', locale: 'en', publishSpecificLocale: 'en', data: { introduction: 'D home new', _status: 'published' } }),
      cms.updateGlobal({ slug: 'homePage', locale: 'zh', publishSpecificLocale: 'zh', data: { introduction: 'D 首页新', _status: 'published' } }),
    ])
    const disk = await homeOnDisk(deletePath)
    expect(localeValue(disk.publicLocales, 'en')).toBe('D home new')
    expect(localeValue(disk.publicLocales, 'zh')).toBe('D 首页新')
    expect(disk.versions.filter((v) => Number(v.latest) === 1)).toHaveLength(1)

    await Promise.all([
      cms.updateGlobal({ slug: 'homePage', locale: 'zh', publishSpecificLocale: 'zh', data: { introduction: 'D 首页重发', _status: 'published' } }),
      cms.updateGlobal({ slug: 'homePage', locale: 'zh', publishSpecificLocale: 'zh', data: { introduction: 'D 首页重发', _status: 'published' } }),
    ])
    expect(localeValue((await homeOnDisk(deletePath)).publicLocales, 'zh')).toBe('D 首页重发')
  })

  it('witnesses the residual upstream defect: reusing a poisoned libsql client without eviction in delete mode drops writes and leaks a write lock', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hiy78-residual-delete-'))
    const dbFile = join(dir, 'residual.db')
    const c1 = createLibsqlClient({ url: pathToFileURL(dbFile).href })
    const c2 = createLibsqlClient({ url: pathToFileURL(dbFile).href })
    try {
      await c1.execute('PRAGMA journal_mode = DELETE')
      await c1.execute('PRAGMA busy_timeout = 0')
      await c2.execute('PRAGMA busy_timeout = 0')
      await c1.execute('CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT)')
      await c1.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['init'] })

      const tx1 = await c1.transaction('write')
      await tx1.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['tx1'] })
      await expect(c2.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['busy'] })).rejects.toThrow(/SQLITE_BUSY|locked/i)
      await tx1.commit()

      // Without eviction, reusing c2 reports apparent success while never committing to disk and leaking the write lock.
      await c2.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['silent-lost-write'] })
      const extRows = externalNodeSqliteQuery<{ val: string }>(dbFile, 'SELECT val FROM t')
      expect(extRows.map((r) => r.val)).toEqual(['init', 'tx1'])
      // Independent writer c1 is now blocked by c2's leaked write lock.
      await expect(c1.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['blocked'] })).rejects.toThrow(/SQLITE_BUSY|locked/i)
    } finally {
      c2.close()
      c1.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

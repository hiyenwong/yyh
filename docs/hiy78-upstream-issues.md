# HIY-78 上游依赖缺陷 Issue 草稿（待审批，严禁直接外发）

> **状态声明**：本文档为内部审阅草稿，**尚未向任何外部 GitHub 仓库提交**。请项目负责人/主人审批确认脱敏与措辞后，再由人工或授权流程向对应上游仓库提交。
>
> **验证基线**：
> - Node.js：`v22.22.3`（macOS / Darwin arm64）
> - `@libsql/client`：`0.14.0`（底层原生绑定 `libsql@0.4.7`）
> - `@payloadcms/drizzle`：`3.94.2`
> - `@payloadcms/db-sqlite`：`3.94.2`
> - `drizzle-orm`：`0.45.2`
> - 复现覆盖 `PRAGMA journal_mode = WAL` 与 `PRAGMA journal_mode = DELETE` 两种日志模式，以及独立只读连接读回验证。

---

## Issue 草稿 1：`@libsql/client`（目标仓库：`tursodatabase/libsql-client-ts`）

### Suggested Title
`Sqlite3Client (file:): failed BEGIN / SQLITE_BUSY poisons cached #db handle, causing subsequent COMMIT to fail with "SQL statements in progress" and non-tx writes to silently remain uncommitted`

### Environment
- Package: `@libsql/client@0.14.0` (native binding `libsql@0.4.7`)
- Runtime: Node.js `v22.22.3` (macOS arm64; reproducible on local `file:` URLs in both `WAL` and `DELETE` journal modes)

### Description
In `Sqlite3Client` (`@libsql/client/lib-esm/sqlite3.js`), a single native SQLite connection handle is cached in the private field `#db`. When an operation encounters `SQLITE_BUSY: database is locked`, the failed statement leaves an active / un-reset statement state on that native connection handle while `#db` remains cached and reused by subsequent calls:

1. **Failed `BEGIN IMMEDIATE` in `Sqlite3Client.transaction()` (`lib-esm/sqlite3.js:109-114`)**:
   ```js
   async transaction(mode = "write") {
       const db = this.#getDb();
       executeStmt(db, transactionModeToBegin(mode), this.#intMode);
       this.#db = null; // A new connection will be lazily created on next use
       return new Sqlite3Transaction(db, this.#intMode);
   }
   ```
   When `executeStmt(db, "BEGIN IMMEDIATE", ...)` throws `SQLITE_BUSY`, `this.#db = null` is skipped. The poisoned `db` stays in `this.#db`. On the next `client.transaction("write")`:
   - `BEGIN IMMEDIATE` and `INSERT` appear to succeed, and `SELECT` inside the transaction returns the newly inserted row.
   - `tx.commit()` fails with `LibsqlError: SQLITE_BUSY: cannot commit transaction - SQL statements in progress`.
   - When combined with an ORM/adapter that catches/swallows `COMMIT` errors (e.g. `@payloadcms/drizzle`), the caller reports success while the transaction is rolled back and absent on disk.

2. **Failed non-transactional write in `Sqlite3Client.execute()` (`lib-esm/sqlite3.js:52-66, 240-274`)**:
   - After a non-transactional `INSERT` throws `SQLITE_BUSY: database is locked`, a subsequent `client.execute("INSERT ...")` on the same client returns `{ rowsAffected: 1, lastInsertRowid: ... }` and `client.execute("SELECT ...")` shows the row.
   - However, an independent SQLite connection does **not** see the row on disk (SQLite cannot autocommit while an active statement remains open on the connection).
   - Worse, that uncommitted implicit transaction leaks a write lock (`SQLITE_BUSY: database is locked` on all other connections), and `ROLLBACK` throws `SQLITE_ERROR: cannot rollback - no transaction is active`, while `client.close()` alone cannot immediately release the lock until the unfinalized statement is garbage-collected.

### Minimal Reproduction

```mjs
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createClient } from '@libsql/client'

for (const mode of ['wal', 'delete']) {
  const dir = mkdtempSync(join(tmpdir(), `libsql-poison-${mode}-`))
  const dbPath = join(dir, 'repro.db')
  const c = createClient({ url: `file:${dbPath}` })
  await c.execute(`PRAGMA journal_mode = ${mode.toUpperCase()}`)
  await c.execute('PRAGMA busy_timeout = 5000')
  await c.execute('CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT)')
  await c.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['init'] })

  // 1. tx1 steals #db and sets this.#db = null.
  const tx1 = await c.transaction('write')
  await tx1.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['tx1'] })

  // 2. Concurrent tx2 lazily opens #db2 (busy_timeout = 0) and fails BEGIN IMMEDIATE.
  //    Because executeStmt throws before `this.#db = null`, poisoned #db2 stays cached.
  try {
    await c.transaction('write')
  } catch (err) {
    console.log(`[${mode}] tx2 BEGIN failed:`, err.code, err.message)
  }

  await tx1.commit()

  // 3. Subsequent tx3 reuses poisoned #db2.
  const tx3 = await c.transaction('write')
  await tx3.execute({ sql: 'INSERT INTO t (val) VALUES (?)', args: ['tx3-after-poison'] })
  console.log(`[${mode}] tx3 inside SELECT:`, (await tx3.execute('SELECT val FROM t')).rows)
  try {
    await tx3.commit()
    console.log(`[${mode}] tx3.commit(): SUCCEEDED`)
  } catch (err) {
    console.log(`[${mode}] tx3.commit(): FAILED:`, err.code, err.message)
    await tx3.rollback()
  }

  const ext = new DatabaseSync(dbPath, { readOnly: true })
  console.log(`[${mode}] independent disk rows:`, ext.prepare('SELECT val FROM t').all())
  ext.close()

  c.close()
  rmSync(dir, { recursive: true, force: true })
}
```

### Observed Output (both `wal` and `delete` modes)

```text
[wal] tx2 BEGIN failed: SQLITE_BUSY SQLITE_BUSY: database is locked
[wal] tx3 inside SELECT: [ { val: 'init' }, { val: 'tx1' }, { val: 'tx3-after-poison' } ]
[wal] tx3.commit(): FAILED: SQLITE_BUSY SQLITE_BUSY: cannot commit transaction - SQL statements in progress
[wal] independent disk rows: [ { val: 'init' }, { val: 'tx1' } ]

[delete] tx2 BEGIN failed: SQLITE_BUSY SQLITE_BUSY: database is locked
[delete] tx3 inside SELECT: [ { val: 'init' }, { val: 'tx1' }, { val: 'tx3-after-poison' } ]
[delete] tx3.commit(): FAILED: SQLITE_BUSY SQLITE_BUSY: cannot commit transaction - SQL statements in progress
[delete] independent disk rows: [ { val: 'init' }, { val: 'tx1' } ]
```

### Expected Behavior
1. A failed `BEGIN` (or any failed `executeStmt`) must reset/finalize the prepared statement immediately on error (in `libsql` / `executeStmt`), and/or evict and close the broken `#db` handle instead of leaving a poisoned handle in `Sqlite3Client.#db`.
2. After `tx1` commits, retrying `c.transaction("write")` and `tx3.commit()` must succeed and persist `tx3-after-poison` to disk in both `WAL` and `DELETE` modes.

### Suggested Fix Direction
- In native `libsql` (`Statement.run` / `Statement.all`) and `executeStmt`: ensure `sqlite3_reset` / `sqlite3_finalize` is unconditionally invoked on error paths (`SQLITE_BUSY` etc.).
- In `Sqlite3Client.transaction()`: if `executeStmt(db, transactionModeToBegin(mode), ...)` throws, close `db` (or clean up any transaction state) and set `this.#db = null` so the failed handle is never reused.
- Additionally, expose an option or per-connection init hook for connection-level PRAGMAs (such as `busy_timeout`), since `this.#db = null` causes `#getDb()` to open fresh native connections without prior PRAGMAs.

---

## Issue 草稿 2：`@payloadcms/drizzle`（目标仓库：`payloadcms/payload`）

### Suggested Title
`@payloadcms/drizzle: beginTransaction + commitTransaction silently swallow COMMIT errors and report rolled-back transactions as succeeded`

### Environment
- Packages: `@payloadcms/drizzle@3.94.2`, `@payloadcms/db-sqlite@3.94.2`, `payload@3.94.2`, `drizzle-orm@0.45.2`, `@libsql/client@0.14.0`
- Runtime: Node.js `v22.22.3`

### Description
There is a double error-swallowing defect across `beginTransaction.js` and `commitTransaction.js` in `@payloadcms/drizzle@3.94.2`:

1. **`dist/transactions/beginTransaction.js` (lines 19–35)**:
   ```js
   const done = this.drizzle.transaction(async (tx) => {
       transaction = tx;
       await new Promise((res, rej) => {
           resolve = () => {
               res();
               return done;
           };
           reject = () => {
               rej();
               return done;
           };
           transactionReady();
       });
   }, options || this.transactionOptions).catch((err) => {
       // Connection failed before callback ran - reject instead of hanging forever
       transactionFailed(err);
   });
   ```
   Once `transactionReady()` has resolved the startup promise, `transactionFailed(err)` is a no-op. Yet `.catch((err) => { transactionFailed(err); })` is attached to `done` itself, which converts **any** rejection thrown after `transactionReady()` — specifically a failure inside `libsqlTx.commit()` (or any driver's `COMMIT`) inside `drizzle.transaction()` — into a **resolved `Promise<undefined>`**!
   When `session.resolve()` later returns `done`, `await session.resolve()` resolves cleanly with `undefined` even though Drizzle already caught the `COMMIT` error and executed `ROLLBACK`.

2. **`dist/transactions/commitTransaction.js` (lines 10–15)**:
   ```js
   delete this.sessions[transactionID];
   try {
       await session.resolve();
   } catch (_) {
       await session.reject();
   }
   ```
   Even if `done` were fixed to propagate the rejection from `COMMIT`, `commitTransaction` wraps `await session.resolve()` in `try { ... } catch (_) { await session.reject(); }` and **never rethrows the caught error**. Calling `session.reject()` on an inner promise that was already resolved by `session.resolve()` is a no-op, so `commitTransaction` still resolves with `undefined`.

### Minimal Reproduction

```mjs
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { beginTransaction, commitTransaction, rollbackTransaction } from '@payloadcms/drizzle'

const dir = mkdtempSync(join(tmpdir(), 'payload-drizzle-commit-swallow-'))
const dbPath = join(dir, 'repro.db')
const client = createClient({ url: `file:${dbPath}` })
await client.execute('PRAGMA journal_mode = WAL')
await client.execute('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)')

const adapter = {
  drizzle: drizzle(client),
  initializing: Promise.resolve(),
  sessions: {},
  transactionOptions: {},
  payload: { logger: console },
  beginTransaction,
  commitTransaction,
  rollbackTransaction,
}

// Poison client.#db with a failed concurrent BEGIN IMMEDIATE
const tx1 = await adapter.beginTransaction()
try {
  await adapter.beginTransaction()
} catch {
  // expected SQLITE_BUSY
}
await adapter.commitTransaction(tx1)

// Retry on the poisoned connection: COMMIT fails inside drizzle/libsql and rolls back,
// yet adapter.commitTransaction(tx3) resolves without throwing!
const tx3 = await adapter.beginTransaction()
await adapter.sessions[tx3].db.run(`INSERT INTO items (name) VALUES ('lost-on-commit')`)

let commitThrew = false
try {
  await adapter.commitTransaction(tx3)
} catch (err) {
  commitThrew = true
  console.error('commit threw:', err)
}

const ext = new DatabaseSync(dbPath, { readOnly: true })
const rows = ext.prepare('SELECT * FROM items').all()
ext.close()

console.log({ commitThrew, rowsOnDisk: rows })
// Observed: { commitThrew: false, rowsOnDisk: [] }
// Expected: commitThrew === true (error propagated to caller)

client.close()
rmSync(dir, { recursive: true, force: true })
```

### Observed Behavior
- `drizzle-orm/libsql/session.js` catches the `COMMIT` failure (`SQLITE_BUSY: cannot commit transaction - SQL statements in progress`), calls `await libsqlTx.rollback()`, and rethrows.
- `beginTransaction.js` swallows the rethrown error in `.catch((err) => transactionFailed(err))`.
- `commitTransaction.js` would also swallow any error in `catch (_) { await session.reject(); }` without rethrowing.
- `commitTransaction(tx3)` resolves normally (`commitThrew: false`), while `rowsOnDisk` is `[]` — **silent data loss**.

### Expected Behavior
1. If `this.drizzle.transaction(...)` rejects **after** `transactionReady()` has settled (e.g. during `COMMIT`), `done` must remain rejected so `await session.resolve()` rejects with the underlying driver error.
2. In `commitTransaction.js`, if `await session.resolve()` rejects, the error must be rethrown to the caller (never silently swallowed).

### Suggested Fix Direction
- In `beginTransaction.js`: track `let ready = false` (set `ready = true` right before `transactionReady()`). In `.catch((err) => { if (!ready) { transactionFailed(err); return; } throw err; })`, only intercept pre-ready startup errors and rethrow any post-ready / `COMMIT` errors. (Attach a no-op error handler only when `reject()` is intentionally invoked via `rollbackTransaction`, so `rollbackTransaction` does not trigger an unhandled rejection.)
- In `commitTransaction.js`: rethrow `err` in `catch (err)` (after best-effort cleanup if still needed) so Payload surfaces HTTP 500 instead of HTTP 200 on failed commits.

---

## Issue 草稿 3：`@payloadcms/db-sqlite`（目标仓库：`payloadcms/payload`）

### Suggested Title
`@payloadcms/db-sqlite: busyTimeout (and WAL synchronous PRAGMA) are only applied to the initial libSQL connection; subsequent connections revert to busy_timeout = 0`

### Environment
- Packages: `@payloadcms/db-sqlite@3.94.2`, `@libsql/client@0.14.0`, `payload@3.94.2`
- Runtime: Node.js `v22.22.3`

### Description
In `@payloadcms/db-sqlite/dist/connect.js` (lines 9–23), `busyTimeout` and WAL `synchronous` PRAGMAs are executed only once when `this.client` is first created:

```js
if (!this.client) {
    this.client = createClient(this.clientConfig);
    if (this.busyTimeout > 0) {
        await this.client.execute(`PRAGMA busy_timeout = ${this.busyTimeout};`);
    }
    if (this.wal) {
        const result = await this.client.execute('PRAGMA journal_mode;');
        if (result.rows[0]?.journal_mode !== 'wal') {
            this.payload.logger.info(`[db-sqlite] Enabling WAL mode with journal size limit ${this.wal.journalSizeLimit}.`);
            await this.client.execute(`PRAGMA journal_mode = WAL;`);
            await this.client.execute(`PRAGMA journal_size_limit = ${this.wal.journalSizeLimit};`);
        }
        await this.client.execute(`PRAGMA synchronous = ${this.wal.synchronous};`);
    }
}
```

However, `@libsql/client`'s `Sqlite3Client.transaction()` (`lib-esm/sqlite3.js:109-114`) transfers ownership of the initial `#db` handle into the first `Sqlite3Transaction` and sets `this.#db = null`. Every subsequent `client.execute()` or `client.transaction()` lazily opens a **brand-new** native SQLite connection in `#getDb()`:

```js
#getDb() {
    if (this.#db === null) {
        this.#db = new Database(this.#path, this.#options);
    }
    return this.#db;
}
```

Because `PRAGMA busy_timeout` (and `PRAGMA synchronous`) are **per-connection** in SQLite, every connection opened after the very first transaction has `PRAGMA busy_timeout = 0` — completely defeating `sqliteAdapter({ busyTimeout: 5000 })` and causing immediate `SQLITE_BUSY` failures under any write contention (which in turn triggers Issue 1's connection poisoning and Issue 2's silent commit loss).

### Minimal Reproduction

```mjs
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '@libsql/client'

const dir = mkdtempSync(join(tmpdir(), 'db-sqlite-busy-timeout-'))
const dbPath = join(dir, 'repro.db')
const client = createClient({ url: `file:${dbPath}` })

// Mirrors @payloadcms/db-sqlite/dist/connect.js
await client.execute('PRAGMA busy_timeout = 5000;')
console.log('Initial connection busy_timeout:', (await client.execute('PRAGMA busy_timeout;')).rows[0])

// First transaction takes ownership of initial #db and sets client.#db = null
const tx1 = await client.transaction('write')
console.log('tx1 busy_timeout:', (await tx1.execute('PRAGMA busy_timeout;')).rows[0])
await tx1.commit()

// Next non-tx execute() lazily creates a new native Database handle
console.log('Post-tx1 client.execute busy_timeout:', (await client.execute('PRAGMA busy_timeout;')).rows[0])

// Next transaction also receives a handle with busy_timeout = 0
const tx2 = await client.transaction('write')
console.log('tx2 busy_timeout:', (await tx2.execute('PRAGMA busy_timeout;')).rows[0])
await tx2.commit()

client.close()
rmSync(dir, { recursive: true, force: true })
```

### Observed Output

```text
Initial connection busy_timeout: { timeout: 5000 }
tx1 busy_timeout: { timeout: 5000 }
Post-tx1 client.execute busy_timeout: { timeout: 0 }
tx2 busy_timeout: { timeout: 0 }
```

### Expected Behavior
Every connection opened by `@payloadcms/db-sqlite` (both subsequent non-transactional connections after a transaction and every transaction connection) should honor the configured `busyTimeout` (e.g. `5000`) and `wal.synchronous` settings rather than silently dropping back to `busy_timeout = 0`.

### Suggested Fix Direction
- Either coordinate with `@libsql/client` to pass per-connection initialization PRAGMAs / `busyTimeout` into `createClient(config)` so `#getDb()` applies them on every newly opened `Database` handle,
- Or, in `@payloadcms/db-sqlite`, wrap `client.transaction()` (and re-apply `PRAGMA busy_timeout` / `PRAGMA synchronous` on newly created connections / transaction sessions) so `busyTimeout` is never lost after the first transaction.

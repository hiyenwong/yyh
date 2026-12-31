# HIY-78 应用层缓解、连接驱逐与残余风险报告

> **结论口径**：本改动仅在应用层实施「同记录互斥串行化 + 失败/重试前强制驱逐并换新 SQLite 连接 + 提交后独立只读连接读回核验 + 结构化告警信号」，**降低公开行/版本/关联写入的部分失败窗口，并将未落盘或持续失败如实暴露给调用方与监控**；**严禁宣称已建立可靠的数据库事务边界**。

---

## 1. 边界遵守核对（总监 7 条硬口径）

| 要求 | 落实情况 |
|---|---|
| 1. 缓解范围边界 | 仅修改应用层代码（`src/lib/payload/serialized-write.ts` 及多步写入接入点）；**未改动任何依赖**（`package.json`、`pnpm-lock.yaml` 零改动）、**未使用 `pnpm patch`**、**未改动 `src/payload.config.ts` 的 WAL 配置**（保持 `wal: true, busyTimeout: 5_000`）、**未触碰任何历史迁移**（`src/migrations/*` 零改动）。 |
| 2. 重试连接驱逐（强制） | 在 `src/lib/payload/serialized-write.ts` 实现 `evictSqliteClient(payload, reason, target)`：通过清空 `adapter.client`、调用适配器原生 `adapter.connect({ hotReload: true })` 建立全新 `@libsql/client` 实例与新 `drizzle` 绑定（同时恢复 `PRAGMA busy_timeout = 5000`），并显式 `close()` 旧连接。所有重试（`publish-one-language.ts`）、错误回填（`putBack`）、`afterErrorHook`、以及 `language-pair.ts` / `discard-draft.ts` / `bulk-unpublish.ts` / `home-versions.ts` 的数据库错误路径均在再次写入前驱逐旧连接。测试实证新旧 `client` 引用严格不等、旧 `client.closed === true`、`PRAGMA busy_timeout === 5000`。 |
| 3. 必备验收用例 | `tests/integration/hiy78-mitigation.test.ts` 在全新独立临时 SQLite 库上同时覆盖 **WAL 模式（`wal: true`）** 与 **`delete` 模式（`wal: false`）**、**双语并发发布**、**同记录同语种并发重发（concurrent resend）**、**真实 `SQLITE_BUSY` 毒化连接驱逐换新**、**持续失败回填与新连接复用**、**post-#21 `HomePage` 权限门禁零锁泄漏与 `beforeValidate`/字段校验立即释锁回归**、以及**独立新建连接 + 独立 OS 子进程 `node:sqlite` 真实落盘核验**（20/20 全部通过）。 |
| 4. 残余风险与监控告警 | 本文第 5 节完整列出残余风险；代码中通过 `logHiy78Alert()` 输出 8 类固定枚举的结构化可检索告警（`component: "hiy78-mitigation"`、`hiy78Event: "HIY78_*"`、`[HIY-78]` 日志前缀），详见第 6 节。 |
| 5. 三份上游 issue 草稿 | 已落盘 `docs/hiy78-upstream-issues.md`，涵盖 `@libsql/client@0.14.0`、`@payloadcms/drizzle@3.94.2`、`@payloadcms/db-sqlite@3.94.2` 三处缺陷与可独立运行的最小复现脚本；**未向外部公开 GitHub 仓库提交**。 |
| 6. HIY-93 维持现状 | **未实现 HIY-93 409 检查**；第 7 节如实披露当前无事务窗口与读回兜底关系，待本缓解验收通过后再重启 HIY-93。 |
| 7. 路径判定与门禁 | **走路径 A**：不改依赖即可通过 `adapter.connect({ hotReload: true })` 安全驱逐并替换单一 `Sqlite3Client` 连接，全部门禁与专项测试通过，按路径 A 创建 Draft PR（不合并、不部署）。第 8 节保留备用 `pnpm patch` 草案供未来上游长期不修时参考。 |

---

## 2. 应用层缓解架构与关键实现

### 2.1 真异步互斥串行化（`src/lib/payload/serialized-write.ts`）
- 使用 `AsyncLocalStorage<Set<string>>` 追踪同一异步调用链已持有的锁键，取代不安全的全局深度计数，确保**并发请求在持锁者 `await` 数据库 I/O 期间严格按 FIFO 队列等待**，同时同一调用链内的嵌套写入直接内联重入而不死锁。
- 跨 hook 场景（`beforeOperation → afterChange / afterError`）通过 `holdWriteLock` / `releaseWriteLock` 绑定到 `req.context`，并在 `withSerializedWrite(key, run, req)` 中识别同请求持锁（避免 `publishOneLanguage` 内嵌 `savePairedLanguage` 死锁）。
- 针对 Payload Global（如 `HomePage`）缺少 `afterError` hook 的限制（兼容 post-#21 HIY-48 权限模型）：
  1. `HomePage` 与 `Quotes` 的 `beforeOperation` 钩子链均确保 `guardManagedOperations` **严居 `oneLanguage.beforeOperation` 之前**，未授权/未分配编辑在获取写锁前即被 403 拒绝，实现零锁获取与零锁泄漏；
  2. 将 `HomePage` 的 `beforeValidate`（`protectLockedHomeItems`）及 `HomePage`、`Quotes` 的全部 `beforeChange` hook 均用 `releaseLockOnError` 包装，并用 `releaseLockOnValidationFailure` 包装 `HomePage` 的字段级 `validate` 校验函数（关系、上传、邮箱），确保任何权限锁定 409、业务拒绝 400/409 或字段校验失败均**立即释放写锁**，绝不等待 90s 看门狗；
  3. `publish-one-language.ts` 在 `afterChange` 抛错前以及 `language-pair.ts` 在 `catch` 块中均主动调用 `releaseWriteLock(req)`；
  4. 保留 90 秒看门狗作为极端内部异常兜底，超时强制释放并输出 `HIY78_LOCK_WATCHDOG_RELEASE` 告警。

### 2.2 强制连接驱逐与换新（`evictSqliteClient`）
通过源码核查 `@libsql/client@0.14.0/lib-esm/sqlite3.js` 与 `@payloadcms/db-sqlite@3.94.2/dist/connect.js` 确认：
- `Sqlite3Client` 并非多连接池，而是持有单个私有 `#db` 原生句柄（`adapter.client` 指向唯一客户端实例，`adapter.drizzle` 绑定该客户端）。
- `evictSqliteClient(payload, reason, target)` 使用按 adapter 串行化的 `WeakMap` 防重入保护：
  1. 暂存 `previousClient = adapter.client`，清空 `adapter.client = undefined`；
  2. 调用 `await adapter.connect({ hotReload: true })`：跳过 `PAYLOAD_DROP_DATABASE`，且在 `push: false` 与未设 `prodMigrations` 下不会推库或执行迁移，仅重建全新的 `Sqlite3Client`、重新执行 `PRAGMA busy_timeout = 5000`（以及 WAL 模式下的 `PRAGMA synchronous = FULL`）、并重新绑定 `adapter.drizzle`；
  3. 调用 `previousClient.close()` 关闭旧连接；
  4. 输出结构化日志 `HIY78_CONNECTION_EVICTED`（含 `clientReplaced: true`、`previousClosed: true`、`reason`、`target`）。
- 业务 4xx 错误（`APIError` 且 `400 <= status < 500`，如表单校验、409 冲突、403/404）**不触发**无谓重连；任何数据库异常、未知异常、`WriteNotOnDiskError`、以及所有重试路径均**强制先驱逐再执行**。

### 2.3 独立只读连接读回核验（`verifyOnDisk`）与重要系统级避坑
- **接入点**：
  - `src/lib/payload/publish-one-language.ts`：核验公开行 `_status === 'published'`、**新发布语种**与**保留语种**公开文本、最新已发布版本保留语种文本、草稿 snapshot 载体保留语种未被破坏、以及仅存在一条 `latest = 1` 且为 `snapshot = 1` 的版本行。
  - `src/fields/language-pair.ts`：核验配对写入的草稿表（`_${base}_v_locales`）或公开表（`${base}_locales`）实际落盘值与写入值一致（支持嵌套字段与 richText JSON 解析）。
  - `src/lib/payload/discard-draft.ts`、`src/lib/payload/bulk-unpublish.ts`、`src/globals/home-versions.ts`：分别核验新版本行、时间戳、下架后无残留 `published` 状态及首页恢复草稿行真实落盘。
- **关键工程避坑（同进程 POSIX `fcntl` / WAL `-shm` 锁保护）**：
  - 实测发现：若在运行 `libsql` 的同一 OS 进程内用 Node 内置 `node:sqlite` 对同一 WAL 文件执行打开并关闭，由于两套静态链接的 SQLite 各自维护独立的 `unixInodeInfo` 表，`node:sqlite` 关闭时会误判自己为最后一个连接并 unlink `-wal`/`-shm` 或破坏 POSIX `fcntl` 锁，导致同进程内 `libsql` 后续出现读不到新写入甚至 `disk I/O error`。
  - 因此生产 `verifyOnDisk` 使用从 `@payloadcms/db-sqlite` 同源解析的 `@libsql/client` 新建独立只读连接（`createClient({ url })` + `PRAGMA query_only = ON` + `PRAGMA busy_timeout = 5000`）：既与 `payload.db.client` 句柄完全隔离（经实证可 100% 检出毒化连接上的未提交“幽灵写入”），又共享同一份 `libsql` 原生 SQLite `unixInodeInfo`，彻底杜绝同进程 WAL 锁破坏。
  - 专项验收测试额外通过**独立 OS 子进程**运行 `node:sqlite` 进行跨进程落盘核验，双重证实真实落盘。

---

## 3. 连接驱逐实证与双模式验收数据

专项测试文件：`tests/integration/hiy78-mitigation.test.ts`（20 个用例全部通过）。

### 3.1 驱逐机制对比实证（WAL 与 `delete` 双模式）

| 场景 | WAL 模式（`wal: true`） | `delete` 模式（`wal: false`） |
|---|---|---|
| 未驱逐直接复用 `SQLITE_BUSY` 毒化连接（上游缺陷对照） | `BEGIN` 失败后重试 `COMMIT` 报 `SQLITE_BUSY: cannot commit transaction - SQL statements in progress`；非事务 `INSERT` 毒化后再写返回成功但独立连接读不到，且写锁泄漏。 | 同左；且在 `delete` 模式下写锁泄漏直接阻塞外部写入（`SQLITE_BUSY: database is locked`），已由专项测试 `witnesses the residual upstream defect` 实证。 |
| 触发 `SQLITE_BUSY` 毒化后**立即调用 `evictSqliteClient`** 再发布 | `clientAfter !== clientBefore`、`clientBefore.closed === true`、`PRAGMA busy_timeout === 5000`，随后单语发布 HTTP 200 且独立连接核验落盘。 | `clientAfter !== clientBefore`、`clientBefore.closed === true`、`PRAGMA busy_timeout === 5000`，随后单语发布成功且独立连接核验落盘。 |
| `afterChange` 第 1 次失败 → 驱逐换新 → 第 2 次重试 | 触发 `HIY78_WRITE_RETRY` + `HIY78_CONNECTION_EVICTED`，`clientAfter !== clientBefore`、`clientBefore.closed === true`、`busy_timeout === 5000`，第 2 次重试成功并落盘。 | 同左，重试成功并落盘。 |

### 3.2 双模式并发与并发重发验收矩阵

| 验收维度 | WAL 模式（REST API + 独立库） | `delete` 模式（Local API + 独立库） | 独立落盘核验方式 |
|---|---|---|---|
| 日志模式确认 | `PRAGMA journal_mode = wal` | `PRAGMA journal_mode = delete` | 独立子进程 `node:sqlite` |
| 双语并发单语发布（`en` + `zh` 同时） | 10 轮全过（叠加其他记录并发草稿写） | 5 轮全过 | 独立 `@libsql/client` + 独立子进程 `node:sqlite` |
| **同记录同语种并发重发（concurrent resend）** | Quotes 5 轮 + HomePage 并发重发全过 | Quotes 5 轮 + HomePage 并发重发全过 | 独立 `@libsql/client` 核验双语公开行与唯一 `latest=1` |
| 持续写入失败 + 回填 + 新连接复用 | `saveVersion` 触发器失败（`afterErrorHook` 驱逐+回填）与 `afterChange` 重试耗尽（`HIY78_WRITE_RETRY_EXHAUSTED`）均如实报错、原公开行恢复、换新后再次发布成功 | `afterChange` 重试耗尽如实抛错、驱逐换新、原公开行恢复、再次发布成功 | 独立 `@libsql/client` 核验 |
| HomePage 权限门禁与拒绝立即释锁 | 未分配编辑/匿名在 `guardManagedOperations` 403 被拒且不触碰写锁；`beforeValidate`（`protectLockedHomeItems` 409）、字段校验（400）及拒绝撤回（400）后均立即释锁且后续发布即刻成功（无 90s 阻塞） | 并发与重发均通过 | 独立 `@libsql/client` 核验 |

---

## 4. 完整门禁与回归结果

实测于分支 `hiyenwong/hiy-78-app-mutex`（基于 post-#21 `main` `35cdf52` rebase 并补齐 HomePage 防护后完整重跑）：
- `pnpm lint`：通过（0 errors, 0 warnings）
- `pnpm typecheck`：通过（0 errors）
- `pnpm build`：通过（Next.js 16.5.1 Turbopack，全部 21 个路由编译与静态页面生成通过）
- `env -u PUBLIC_LOCALES pnpm test:coverage`：通过 —— **66/66 测试文件通过，610 passed | 7 skipped（共 617 用例）**；覆盖率 **Statements 93.24% / Branches 86.43% / Functions 94.33% / Lines 96.09%**（全项高于 80% 门槛；其中 `src/lib/payload/serialized-write.ts` 为 Statements 92.35% / Functions 96.66% / Lines 97.18%）
- 专项测试 `tests/integration/hiy78-mitigation.test.ts`：**20/20 全部通过**（覆盖互斥与告警 4 例、WAL 模式 9 例含 HomePage 权限顺序与 `beforeValidate`/字段校验释锁 2 例、`delete` 模式 7 例）

---

## 5. 残余风险清单（必须如实向运维与业务披露）

本应用层缓解**不是可靠事务边界**，以下残余风险客观存在，需靠监控告警与上游修复逐步清零：

1. **`delete` 模式（及 WAL 模式未保护路径）毒化连接写锁泄漏**：
   - 若**未被本互斥/驱逐包裹的写路径**（如普通单语句写、第三方脚本、或 Payload 内部直接调用）遭遇 `SQLITE_BUSY` 毒化后，在驱逐发生前又在同一句柄上执行了第 2 次写入，SQLite 会陷入无法自动提交的隐式事务并泄漏写锁；此时 `ROLLBACK` 报 `no transaction is active`，甚至调用 `client.close()` 也需待 V8 GC 回收未析构 `Statement` 或进程重启才能彻底释放写锁。
   - 在 `delete` 日志模式下读写锁争用更剧烈，该泄漏会放大为全库写入阻塞；因此生产环境必须保持 `wal: true`（严禁回退 `delete` 模式）。
2. **非原子多语句写入的部分失败窗口（缩小但未消除）**：
   - `defaultBeginTransaction` 仍返回 `null`，Payload 的公开行更新、版本行写入与关联写入之间无数据库事务包裹。
   - 若发生进程崩溃（OOM / `SIGKILL`）、或 Local API 调用在 `saveVersion` 阶段失败（Payload Local API 不执行 `afterError` hook）、或 `putBack` 自身再次失败（记录 `HIY78_PUTBACK_FAILED`），磁盘上仍可能残留公开行与版本行短暂不一致。
3. **极端场景下重试仍可能持续失败**：
   - 当存在外部长写锁（如异常慢备份/运维手动锁库）或磁盘满/权限错误时，驱逐换新后的重试仍会耗尽并向前端返回 5xx 错误（`HIY78_WRITE_RETRY_EXHAUSTED`），需人工排查与重发。
4. **读回不一致（`HIY78_READBACK_MISMATCH`）**：
   - 独立只读连接核验失败时会抛出 `WriteNotOnDiskError` 并阻止返回假成功，但若该不一致由外部并发进程覆盖或底层存储异常造成，系统无法自动推断业务期望值，需人工核对内容。
5. **单进程内互斥边界**：
   - `writeQueues` 驻留于单 Node.js 进程内存；当前站点为单实例 SQLite 部署，若未来扩展为多进程/多实例共享同一 SQLite 文件，进程内互斥无法跨进程生效。

---

## 6. 结构化监控告警信号（运维接入指南）

所有告警均通过 `payload.logger`（Pino JSON 日志）输出，统一携带：
- `component: "hiy78-mitigation"`
- `hiy78Event: "<EVENT_CODE>"`
- `msg: "[HIY-78] <EVENT_CODE>: ..."`

同时兼容结构化日志查询（`component == "hiy78-mitigation"`）与纯文本检索（`grep 'HIY78_'`）：

| `hiy78Event` | 级别 | 触发含义 | 关键字段 | 运维告警建议 |
|---|---|---|---|---|
| `HIY78_CONNECTION_EVICTED` | `warn` | 失败/重试前已驱逐旧 SQLite client 并换取新连接 | `reason`, `target`, `clientReplaced`, `previousClosed`, `activeSessions` | 统计 5 分钟频次；突增（如 >3 次/5m）触发 Warning，排查锁争用 |
| `HIY78_CONNECTION_EVICTION_FAILED` | `error` | 驱逐后重建连接失败 | `reason`, `target`, `activeSessions`, `err` | **立即 Critical 告警**，检查数据库文件权限、磁盘空间及写锁阻塞 |
| `HIY78_CONNECTION_EVICTION_UNSUPPORTED` | `warn` | 当前适配器未暴露可替换 client（例如非 SQLite 适配器或测试 mock） | `reason`, `target` | 生产出现应立即告警，说明适配器结构发生变化 |
| `HIY78_WRITE_RETRY` | `warn` | 多步发布第 1 次失败，已驱逐连接并进入重试 | `flow`, `target`, `attempt`, `err` | 监控趋势；连续触发说明存在持续写竞争 |
| `HIY78_WRITE_RETRY_EXHAUSTED` | `error` | 驱逐换新后重试仍失败，已触发回填并向客户端报错 | `flow`, `target`, `attempts`, `err` | **立即 Critical 告警**，核查请求失败与数据库健康度 |
| `HIY78_READBACK_MISMATCH` | `error` | 写后独立只读连接读回与期望落盘状态不一致（已阻断假成功） | `what`, `target`, `failures` | **立即 P1 告警**，核查目标记录公开行与版本行一致性 |
| `HIY78_PUTBACK_FAILED` | `error` | 失败后恢复原公开行（`putBack`）也失败 | `target`, `err` | **立即 P1 告警**，目标记录可能处于部分写入态，需人工核查 |
| `HIY78_LOCK_WATCHDOG_RELEASE` | `error` | 写锁超过 90s 未释放被看门狗强行解锁 | `target`, `timeoutMs` | **立即 Critical 告警**，检查是否有未捕获异常跳过释放路径 |

---

## 7. HIY-93 现状与交集风险

- **严格维持现状**：本变更**未实现 HIY-93 的共享字段 409 冲突检查**，不修改 HIY-93 相关接口契约。
- **当前交集风险**：
  1. 由于 `sqliteAdapter` 未开启 `transactionOptions`（`defaultBeginTransaction` 返回 `null`），实际不存在跨查询数据库事务；在无事务环境下，HIY-93 共享字段基线检查若直接落地，无法保证检查与后续公开行/版本/关联写入的原子性。
  2. 并发失败时仍存在部分公开行、版本或关联写入残留窗口（如 `quotes.sourceUrl` 共享字段泄漏问题仍待 HIY-93 专项关闭）。
  3. 本次落地的写后独立读回校验（`verifyOnDisk`）在 HIY-93 实施前兼作「未落盘/状态偏离探测兜底」，确保不再将静默丢失报告为成功。
- **后续门禁**：待本 HIY-78 应用层缓解经验收并合入后，再基于最新基线重启 HIY-93 设计与验收。

---

## 8. 附录：备用 `pnpm patch` 方案草案（未实施，仅作评估参考）

> **声明**：本 PR **未执行任何 `pnpm patch`**，未修改 `package.json` 或 `pnpm-lock.yaml`。仅当上游长期未修复且团队决定引入真正数据库事务边界时，可按以下草案评估审批后实施：

1. **补丁 1：`@libsql/client@0.14.0`（`lib-esm/sqlite3.js` & `lib-cjs/sqlite3.js`）**
   - 范围：`Sqlite3Client.transaction()` 中 `executeStmt(db, BEGIN)` 失败时 `db.close(); this.#db = null;`；`executeStmt` 发生 `SQLITE_BUSY` 时关闭并重置 `#db`；`#getDb()` 支持注入默认 `busy_timeout` PRAGMA。
2. **补丁 2：`@payloadcms/drizzle@3.94.2`（`dist/transactions/beginTransaction.js` & `dist/transactions/commitTransaction.js`）**
   - 范围：`beginTransaction.js` 区分 `ready` 前后错误，不再吞 `COMMIT` 阶段 rejection；`commitTransaction.js` 在 `catch (err)` 中重新抛出错误而非静默吞错。
3. **补丁 3：`@payloadcms/db-sqlite@3.94.2`（`dist/connect.js`）**
   - 范围：将 `busyTimeout`（及 WAL `synchronous`）透传至每次新建连接或事务会话，避免首个事务后退化为 `busy_timeout = 0`。
4. **升级影响与回滚路径**：
   - 升级影响：每次升级 `payload` / `@payloadcms/*` / `@libsql/client` 均需重新校验或移除对应 patch；且启用 `transactionOptions` 前须额外处理历史迁移 `20261226_162208_media_rights_optional` 内自含 `BEGIN IMMEDIATE` 的嵌套事务冲突。
   - 回滚路径：移除 `package.json` 中 `pnpm.patchedDependencies` 及 `patches/*.patch`，执行 `pnpm install --frozen-lockfile=false` 即可完整回滚至纯上游包，应用层互斥与读回校验保持兼容无需回滚。

# HIY-70 — SQLite WAL / busy_timeout / 写入事务 隔离验证方案与依赖清单

> 来源：PR #10 评审后续不急项。问题：图片保存分多步写库且未设 busy_timeout，撞上部署迁移等写入会保存失败、极少数丢 alt。
> 本文档为只读分析 + 方案：不实施、不改代码、不提交、不连生产。
> v9（2026-12-29）：按 v8 闸门终审（仅撤闸门检查未关闭）修订该节。修订记录（v1→v9）见文末。
> **裁决口径：文档修正通过与后续隔离实测通过分开裁决；复审通过前不实施、不放行生产。**

## a. 现状判定

### a1. 日志模式：rollback（默认 delete），未开 WAL

- `src/payload.config.ts:65-69` 的 `sqliteAdapter({ client: { url }, migrationDir, push: false })` 没有传 `wal`，`@payloadcms/db-sqlite@3.94.2` 的 `wal` 默认为 `false`（`dist/index.js:30-47`）。当前 `data/yyh.db` 由适配器创建，journal_mode 为 SQLite 默认的 **rollback（delete）** 模式。
- 只有测试里显式开过 WAL：`tests/integration/cms/backup.test.ts:16`（`PRAGMA journal_mode = WAL`），仅作用于临时库。

### a2. busy_timeout：未设置（默认 0，撞锁立即失败）

- 适配器 `busyTimeout` 默认为 `0`（`dist/types.d.ts:47-49`、`dist/index.js:61`），`payload.config.ts` 未设置 → **应用进程任何写操作撞锁立即抛 `SQLITE_BUSY`，不等**。
- 唯一设过 busy_timeout 的地方是迁移 `src/migrations/20261226_162208_media_rights_optional.ts:62`：`atomically()` 在自己的连接上 `PRAGMA busy_timeout = 10000` 后 `BEGIN IMMEDIATE`。该 PRAGMA 只作用于迁移进程的那一个连接，且迁移注释明确说明「The waiting time is not put back afterwards」——对应用连接无影响。
- 关键不对称：迁移连接等 10 秒；**应用连接等 0 秒**。部署时 `scripts/deploy.sh:151-152` 在重启前跑 `pnpm payload migrate`（旧站仍在服务），迁移持有写锁期间，旧站的图片保存立即失败。

### a3. 图片保存的多步写库路径

确认的多步路径在导入脚本 `scripts/lib/import-local-design.ts`：

- `importImage()`（`scripts/lib/import-local-design.ts:28-45`）：先 `cms.create({ collection: 'media', locale: 'en', ... file })`（写 media 主行 + `media_locales` 的 en alt），再 `cms.update({ collection: 'media', id: doc.id, locale: 'zh', data: { alt: zh.alt, ... } })`（写 zh alt）。
- **Payload local API 默认无操作级事务**：`@payloadcms/db-sqlite` 的 `defaultBeginTransaction` 返回 `null`，即 Payload 不为单次 create/update 包事务，调用方看到的是 adapter 逐语句执行。因此不能声称「单次调用天然原子」，跨调用（create → update 之间）更没有事务边界。本问题的缺口恰好在两次调用之间。
- 第二步撞锁失败时，图片已入库但 **zh alt 缺失**；且重跑不会修复——`importImage()` 开头按 filename 查到 existing 就直接 `return existing.id`（`scripts/lib/import-local-design.ts:31-34`），不会补写缺失的 zh alt。这就是「极少数丢 alt」的完整机理。
- 后台管理端保存单张图片同样走 Payload 操作（无事务包裹逐语句提交），保存期间撞上持锁方一样可能失败——缺口形态不同（单操作多语句 vs 多操作），但没有事务 immunity。

### a4. 备份链路的 WAL 兼容性现状

- `src/lib/payload/backup.ts` 用 `node:sqlite` 的 `DatabaseSync` + `backup()`：只读打开源库（`backup.ts:65`），`backup(db, dest)`（`backup.ts:67`）走 SQLite 的 `sqlite3_backup` API。集成测试 `tests/integration/cms/backup.test.ts` 已在 WAL 临时库上验证了 create→restore→sha256 manifest 全链路。
- `manifest.json` 在 db 快照 + media 拷贝**都完成之后**生成（`backup.ts:72`），快照目录自洽；WAL 不改变快照目录布局（`yyh.db` + `media/` + `manifest.json`）。
- 已知边界（WAL 下才需要诊断）：进程崩溃留下「热 `-wal`」时，`backup.ts:65` 的 `{ readOnly: true }` 打开在某些文件状态下可能报 `SQLITE_CANTOPEN`。详见 c5 的四组合诊断——**不为此自动改用可写连接截断源 WAL**。
- `deploy.sh:141-149` 的部署前快照在重启之前、迁移之前执行。**注意：deploy.sh 自身没有任何停写/排空控制**（见 c7、d3），顺序正确 ≠ 快照与流量隔离。

## b. 建议改动清单（代码文件 + 行级位置）

### B1. 开启 WAL —— `src/payload.config.ts:65-69`

```ts
db: sqliteAdapter({
  client: { url: env.DATABASE_URL },
  migrationDir: resolve('src/migrations'),
  push: false,
  busyTimeout: 5_000,           // 隔离验证初值，见 B2
  wal: { synchronous: 'FULL' }, // journal_size_limit 不传，取舍见下
}),
```

**journal_size_limit 取舍（二选一已评估，选 A）：**

适配器实际行为（`dist/index.js:46`、`dist/connect.js:15-20`）：无论传不传，构造时都会填默认 `67108864`；但 `connect.js` 只在**从非 WAL 切换到 WAL 的那一刻**执行 `PRAGMA journal_size_limit`，**已处于 WAL 的库每次重连该 PRAGMA 都不会执行**——重连后 `PRAGMA journal_size_limit;` 实测为 **-1（无限制）**。

- **选项 A（选定）**：接受适配器默认连接行为，放弃「持续 64MiB 上限」这一保证。
- **选项 B**：另设计逐连接设置并验证。成本高于收益，不选。
- **增长机制的正确表述**：`journal_size_limit` 是 **WAL reset 时**限制保留尺寸的设置（sqlite.org/pragma.html#pragma_journal_size_limit）；**完成一次 checkpoint 不保证发生 WAL reset**，**备份进程退出也不保证触发 checkpoint**——`backup.ts:65-69` 关闭的是只读源连接，只读连接收尾不驱动 checkpoint。WAL 实际增长取决于 auto-checkpoint（**按页计，默认约 1000 页，不是时间单位**）、显式 checkpoint 与连接关闭时机，须以 c 节实测与监控兜底，而不是依赖该参数。

**容量监控与边界（选 A 的配套要求）：**

1. 监控项与频率：`ls -l data/yyh.db-wal` 大小，**每次部署窗口记录一次 + 每日定时巡检一次**。
2. 基线统计量（v6 写死）：基线 = **WAL 开启后首周 7 个日观测值的最大值**（`max(7 日)`）。边界规则：
   - 首周未满 7 天 → **不启用「超基线倍数」阈值**（v7 限定口径），观测照常记录；连续增长检测（第 3 条）不受首周限制、始终生效，第 7 天观测后补设倍数阈值；
   - 某日 `-wal` 不存在（已被 checkpoint 回收）→ 该日记为 0，参与 max 计算；
   - 连续 7 日全 0 → 基线 = 0，「超基线 5 倍」规则不触发（0 的倍数无意义），只靠第 3 条连续增长检测。
3. 异常阈值（两条**独立生效**）：
   - **连续增长**：`-wal` 大小连续 3 个巡检点单调增长（与基线无关，基线为 0 或首周未满时也生效）。首周未满时的「只告警不处置」是**运行选择**（避免无基线期误操作），但**紧急容量事件不受此限——磁盘紧张或 -wal 增长威胁磁盘时，无论是否首周一律升级处置**；
   - **超基线**：超过基线 5 倍（仅基线 > 0 且首周已满时生效）。
4. 处置责任人：**部署责任人**（部署窗口发现）/ **on-call**（巡检发现）；处置动作 = 排查悬挂连接（`lsof data/yyh.db*`），确认无长读后手动 `wal_checkpoint(TRUNCATE)` 并**检查返回码（busy = 仍有持锁者，先清连接再试）**，留档。
   - **手动 TRUNCATE 边界（v5 限定）**：仅限授权维护窗口由责任人执行；与 c5 的「不自动截断源 WAL」不冲突——c5 禁止的是 backup 流程内自动截断，本处是有记录的人工运维动作。
5. drill 实证（入 c 节）：真实保持一个长读事务，观察 WAL 增长与释放后恢复，记录曲线——不靠「Payload 查询都是短语句」当保证（同 backup 读锁修正，须实测）。

**其余修正：**

- ~~「读不阻塞写、写不阻塞读，前台读不再被卡」~~ **删除「完全不被卡」表述**。官方 WAL 文档第 9 节列出的读方 BUSY 实例：**exclusive locking mode 下、数据库崩溃恢复期间、最后一个连接清理 WAL 时**，读方可能收到 `SQLITE_BUSY`。本文档不写未核实的「checkpoint 竞争」机理，直接以上述官方实例为准：读写 normally 互不阻塞，但上述场景 BUSY 可能发生，调用方需能重试。
- 同卷是必要条件**但不足够**：db/-wal/-shm 必须位于**支持共享内存映射的本地文件系统**（`mmap` -shm）。NFS 等网络文件系统不满足；容器/部署形态变更（挂载方式改变）时须重新确认。
- 首次切换需要锁：`PRAGMA journal_mode=WAL` 首次执行需获得排他窗口（`SQLITE_BUSY` 风险），**必须安排在停写部署窗口内**由 migrate 进程完成。
- 风险：journal_mode 持久写入库文件，**无法通过回滚代码撤销**；前提是 d1 的 WAL-reset 前置已闭环。
- 回滚：显式切回 DELETE 前**必须先**① 撤掉配置中的 `wal`（否则重启又开 WAL）② 停掉定时备份 cron ③ 正常关闭全部连接（应用进程、cron、临时脚本）；然后由唯一剩余连接执行 `PRAGMA journal_mode=DELETE;`，确认返回 `delete`、`-wal`/`-shm` 消失，再跑 c1 基线 drill 复核。

### B2. busy_timeout —— 同 `src/payload.config.ts:65-69`（与 B1 同一处）

- 值：**5000ms，隔离验证初值**，非最终承诺值；覆盖矩阵（下）全过后才可定为生产值。
- 语义边界：连接级等锁参数。busy handler **可能被跳过不调用**（如检测到死锁立即返回 BUSY），计时是「每次重试检查」而**非严格 deadline**——**等待方可能几乎立即收到 BUSY，也可能等到约预算时长**，任何「≤预算」「恰好 N 秒」的表述都不成立。删一切绝对化表述。
- **覆盖矩阵（每格在 c3/c4 实测读回）**：

| 连接 | 谁设 busy_timeout | 读回值（预期） | 撞锁行为（预期，约数） |
|---|---|---|---|
| 旧应用进程（配置上线前已运行） | 无人设 | 0 | 立即 BUSY（现状，不改） |
| 新应用进程（适配器 connect，`connect.js:11-13`） | adapter | 5000 | 约数秒内等待或较早 BUSY，记录实测 |
| **libsql `client.transaction()` 路径——两个连接分开读回**（机制见下，v5 更正归属） | 事务句柄连接：connect 时已设；**事务后 `client.execute` 懒新建的连接：无人设** | **事务句柄连接 5000；懒新建连接 0** | **懒新建连接立即 BUSY——已知 timeout=0 路径** |
| node:sqlite 备份独立连接（`backup.ts:65`） | 无人设 | 0 | backup 复制步骤持源读锁（见 c3 第 4 条），normally 不等写锁 |
| 迁移连接（`20261226_162208` 自行设置） | 迁移自身 | 10000 | 约 10 秒预算内等待（既有行为） |
| synchronous / journal_size_limit 读回 | adapter | synchronous=FULL；首次切换后 journal_size_limit=67108864、**重连后 -1** | 记录实测值 |

- **事务路径机制（v5 已核实源码，替换 v4 归属错误）**：`@libsql/client@0.14.0` `sqlite3.js:123-127`——`transaction()` 取**当前**连接执行 `BEGIN`，把**原连接**交给事务句柄，然后 `this.#db = null`（:126，注释「新连接将在下次使用时懒创建」）；后续 `client.execute` 经 `#getDb()`（:160-164）**懒新建物理连接**，新连接上没有重跑 connect 时的 busy_timeout PRAGMA。**结论：timeout=0 的是「事务之后懒新建的连接」，不是「事务句柄所在的连接」**。验收必须**分别**读回这两个连接的参数（事务句柄连接预期 5000；懒新建连接预期 0），不得混读成「该连接」。
- **事务 API 区分**：
  - **原生 `BEGIN IMMEDIATE` 不会转移物理连接**——迁移注释（`20261226_162208_media_rights_optional.ts:51-54`）已写明：SQLite client 只在**它自己的 `transaction()` 被调用时**才换连接；手写 BEGIN 一直在原连接上，busy_timeout 生效。
  - `payload.db.beginTransaction()`：默认实现返回 `null`（即 Payload 无操作级事务，见 B3 前提）。
  - adapter 底层 `client.transaction()` / Drizzle 事务入口：经上述懒新建机制产生无 timeout 新连接，**单列验证**。
- **第三行行动项（流程同 v4）**：先判定本期 Payload 调用范围是否可达该路径（列真实调用链：哪些操作经 Drizzle 事务入口、哪些只走裸语句）；不可达 → 调用链依据留档；可达 → 影响面 + 缓解后复测；实测无法复现 timeout=0 → 接受，但必须有复现尝试的完整记录（操作序列、两个连接的参数读回），不接受「跑了一次没失败」。
- **行动项处置记录（实施期补，2026-12-29；复审后附源码级调用链依据）**：已按两步复现并留证（`acceptance/d2b-sequence.mjs`、`acceptance/d2b-supplement.txt`）——① 路径确证：`client.transaction()` 被调用即触发 `#db=null` 换连接，直接用 libsql client 复现成功；② 两段读回：事务句柄连接 busy_timeout=**5000**（connect 时设置的值，原生 BEGIN 不换连接），事务后懒新建连接=**0**（已知 timeout=0 路径确证）。
  **本期 Payload 真实调用链（源码依据，2026-12-29 复审补）**：`@payloadcms/db-sqlite@3.94.2` `dist/index.js:103`——`beginTransaction: args.transactionOptions ? beginTransaction : defaultBeginTransaction()`；本配置**未设 `transactionOptions`** → adapter 的 `beginTransaction` 为 `defaultBeginTransaction()`（返回 null，见 `payload/dist/database/defaultBeginTransaction.js`）→ Payload 的 `initTransaction` 不会发起 Drizzle 事务 → drizzle-orm libsql `session.transaction()`（`drizzle-orm@0.45.2/libsql/session.js:60-62`，内部调 `client.transaction()`）**在本期配置下不会被正常操作触发**。结论：该 timeout=0 路径**本期未证实可达（经正常 Payload 操作）**，列为**后续观察项**——若未来设置 `transactionOptions`（本方案明确禁止，见 B4 红线）或升级 libsql/适配器改变了该接线，按 c8 矩阵第三行复验；此前任何经 `client.transaction()` 的手写脚本须自带 busy_timeout（沿用 `atomically()` 模式）。
- **atomically() 定位（v5 更正）**：`20261226_162208` 的 `atomically()` 用原生 BEGIN、在原连接（已设 timeout）上执行，**不是** `client.transaction()` 路径的示范；该迁移保留不改即可，无需任何调整。
- `file:` URL 前缀约束（`index.js:33`）**只作用于 `wal` 选项**，**不约束 busyTimeout**——两件事分开记录。
- 回滚：删配置项即恢复默认 0，纯代码回滚，无数据影响。

### B3. 图片保存幂等修复 —— `scripts/lib/import-local-design.ts`（可实施细节版）

前提：adapter `defaultBeginTransaction` 返回 `null`，Payload 无操作级事务。**本期不启全局事务**，理由：① 范围控制——本期只修 alt 缺口；② 手写 `BEGIN` 的既有迁移（`20261226_162208`）与外层事务不兼容（该迁移注释自己说明事务包裹会让 BEGIN 失败）；③ 全局事务是未验证的行为改变，须单独立项验证，不附带在本期。**删除「嵌套 Local API 写天然与外层事务不兼容」的普遍断言**（嵌套调用可传同一 `req.transactionID`，兼容性与本方案无关，不作声称）。

1. **稳定素材归属规则**：判据固定——`filename` 以 `modao-local-` 前缀开头 **且** `credit === 'MoDao design export'` **且** `copyright === 'Local demonstration only'`（三项全中）。歧义 → 拒绝自动补写，记录媒体 ID + 歧义字段，产出人工报告。
2. **导入期间的编辑约束（v5 写死二选一）**：**选定模式①——导入期间暂停后台编辑（运维约束）**：导入窗口由操作人在 runbook 中宣布，期间不得登录后台编辑媒体；写前重读仅用于判断「补写目标仍为空」，**不是**冲突拒绝机制（read 之后仍可能被并发修改，文档承认这一点，不把重读当并发控制）。默认实施模式①。****模式②（仅在运维无法满足暂停约束时退回，且须随实施重新送审）**：原子条件更新 + 影响行数检测——`UPDATE ... WHERE id=? AND (alt IS NULL OR alt='')`，**成功恰影响 1 行；影响 0 行 = 冲突（他人已写入），拒绝并报告；任何非 1 行数（含 >1，理论防御）也拒绝**（不写「≤1」）。
3. **只补确实缺失的语言字段，保留非空值**：按第 2 条选定模式核验后，仅当 `alt` 为空串/null 才 `cms.update` 补写 zh alt；**已有非空 alt 一律保留**（含人工改过的）。补写返回后**读回核验**（再查一次 zh alt）确认落库。
4. **失败不传播成功**：任何阶段失败的素材**不得返回成功 ID、不得进入 `mediaIds` 缓存、不得作为成功素材传播给条目**——`saveImage` 拿到失败必须中断或按显式策略跳过并汇总，禁止「先记 ID 后补写」式的乐观传播。
5. **崩溃恢复：pending 意图（v6 修正终结窗口）**：意图状态机 = `pending-create → created → zh-written → verified`，**只有 `verified` 才终结意图**；`created` 只是中间状态（create 返回后、zh update 之前崩溃时，日志里 pending/created 已存在但意图未终结，扫描**不会**漏——v5 的「created 即完成标记」会把此窗口误判为已完成，已修正）。规则：
   - `cms.create` **之前**：持久化意图记录（独立日志文件：`filename`、stage=`pending-create`、时间戳），**等日志落盘（append + fsync）之后才发起 create**——意图必须先于操作持久化，否则「create 前崩溃」无任何记录；
   - create 成功 → 追加 `created`（记录 ID）；zh update 成功 → 追加 `zh-written`；读回核验通过 → 追加 `verified`（**意图终结**）；
   - 重启发现规则 = 扫描**所有未达 `verified` 的意图** → 对每个 filename **核实库中实际记录**（doc 是否存在、zh alt 状态）→ 走补写（继续到 verified）或人工决策；
   - 备选（实施时二选一写死）：**全量受控来源扫描恢复**——启动时按导入来源 filename 清单全量核对库状态，不依赖意图日志；
   - **catch 日志是错误处理、不是崩溃保证**，不得作为恢复机制的唯一依据。
6. **失败记录，不自动删除**：catch 后记录**媒体 ID（若已取得）、filename、阶段（`pending-create` / `created` / `zh-written` / `after-verify`）、locale、错误码/信息**到结构化汇总，继续或中断。
7. **范围边界**：只补 `alt`；`gallerySection` 不补；`saveEntry` / `saveQuotes` / `taxonomyTerms` 的多步写缺口不在本期修复；`mediaIds` 同 basename 缓存行为不变。
8. **B3 故障注入验收**（实施时随代码提交，隔离环境）：
   - **间隙矩阵**（每个间隙独立注入崩溃/失败，重跑后断言恢复行为一致）：`pending-create→created`（create 前崩溃：意图已落盘、库无记录 → 扫描发现、重跑创建）、`created→zh-written`（create 返回后崩溃：意图未终结 → 扫描发现、zh alt 缺失 → 补齐到 verified）、`zh-written→verified`（update 后核验前崩溃：读回重验 → 补 verified）；
   - 第二写失败→媒体保留、汇总含 filename+阶段、重跑后 alt 补齐且不重复建条目；
   - 同名冲突（人工上传同 filename 无标记）→ 拒绝补写、报告、人工文件不被改；
   - 已有翻译保留；
   - create 响应前崩溃（模拟）→ 意图日志可发现、重跑幂等；
   - 失败素材不向条目传播（断言 `entry.images` 不含失败 ID）。

### B4.（可选清理）`src/migrations/20261226_162208_media_rights_optional.ts:61-71`

- 该迁移的 `atomically()`（自建 busy_timeout + 原生 BEGIN IMMEDIATE，原连接执行）**保留不改**；它不是 `client.transaction()` 路径的示范，也与 B2 第三行的懒新建连接问题无关。未来新迁移沿用此模式。

## c. 隔离验证计划（全部在本地/临时库，不碰生产）

前置：`pnpm install`。**每个 drill 结束必须读回连接参数**（`PRAGMA journal_mode`、`PRAGMA busy_timeout`、`PRAGMA journal_size_limit`、`PRAGMA synchronous`）**并跑 `PRAGMA integrity_check` 与 `PRAGMA foreign_key_check`**，记录实测值。

### c1. DELETE 基线（真实入口 + 拒绝路径 + 引用恢复）

**验收必须走真实入口** `pnpm archive:backup create <dir>` / `pnpm archive:backup restore <快照> <新目录>`（`scripts/archive-backup.ts`）。**隔离 env 必须完整**（`src/lib/env.ts:7-27` 强制）：`APP_ENV=test`、`CONTENT_SOURCE=payload`、`DATABASE_URL=file:<临时>/base.db`、`MEDIA_DIR=<临时>/media`、独立 `PAYLOAD_SECRET`/`PREVIEW_SECRET`。

**分两组**：

- **组一 · 合成 SQLite 基线**（步骤 1-6）：纯 sqlite3 CLI 造库，验证备份链路本身。
- **组二 · 真实 Payload 库**（步骤 7）：用真实 Payload 迁移 + 媒体 fixture 建库（`payload migrate` 产物 + fixture 图片），验证引用恢复。

1. sqlite3 CLI 建临时库，确认 `PRAGMA journal_mode;` 返回 `delete`；建表插数；`media/` 放 2 个文件。
2. `pnpm archive:backup create <快照>` → 预期成功；对同一 destination 重跑 → **预期拒绝**（目标已存在）。
3. 篡改快照内一个媒体文件 → `pnpm archive:backup restore` → **预期拒绝**（checksum 错）。
4. **拒绝后的再恢复**：重新生成未篡改快照（或取另一份有效快照）再 restore → 预期成功，证明拒绝不留半成品。
5. **重复 restore 到同一目标**：对同一 restored 目录再 restore → 预期拒绝。
6. 恢复成功后：sqlite3 CLI 实测数据、`integrity_check`=`ok`、`foreign_key_check` 空、媒体文件逐字节 `cmp`。
7. **真实 Payload 引用恢复**：用恢复目录 + 隔离 env 起一次最小 Payload（`payload run` 脚本），查询 media 文档的 upload 字段与 `sizes` 各档，确认引用可解析、文件名与磁盘一致。
8. **verify 入口**：`scripts/archive-backup.ts` 无 verify 子命令。实施时随验收新增脚本 `scripts/archive-backup-verify.ts`（`import { verifyBackup } from '../src/lib/payload/backup'`，打印 manifest 并退出），执行方式 `pnpm payload run scripts/archive-backup-verify.ts <快照>`——**`payload run` 接收脚本文件路径，不收裸表达式；且只透传位置参数（`--` 开头的 flag 被 payload CLI 的 minimist 吃掉），无副作用 help 用裸词 `help`**；c2/c6 的 verify 步骤统一走此入口。**实施要求（v9 补）**：`help` 探针无副作用（用作导入闸门正控的只读探针，见 c7 检查单第 1 条），且正负控共用同一隔离 env。

### c2. WAL 活连接备份（真实 CLI 造数 + 真实入口备份）

1. sqlite3 CLI 打开复制库，`PRAGMA journal_mode=WAL;`（返回 `wal`）；CLI 进程保持不退出（活连接）。
2. 经 CLI 插入第二批数据，不 checkpoint、不退出。
3. 另一进程跑 `pnpm archive:backup create`。
- 预期：备份成功；恢复后 sqlite3 CLI 实测第二批数据在库中；逐文件比对通过。
- 备份输出库 journal_mode **实测为 wal**。验收标准：**快照库独立可恢复**（恢复目录内无 -wal/-shm 也能打开、数据完整），不以「侧文件永不出现」为断言。

### c3. 两进程一致性与等锁实测（真实 adapter 作等待方）

等待方**必须用真实 libsql/adapter 连接**（不能只用 sqlite3 CLI 模拟），持锁方可用 sqlite3 CLI。

**屏障握手**：持锁方**先 `BEGIN IMMEDIATE` 成功取得锁，再写 `locked.flag` 通知 ready**；等待方用**单调时钟**（`performance.now()` / `process.hrtime.bigint()`）计时，容差 ±0.5s。

1. 持锁方持锁 10s；等待方（真实 adapter，busy_timeout=5000）发写 → 预期：约 5s（±容差）内 BUSY 或较早 BUSY，记录实测；**busy handler 可能不调用，返回时间非 deadline**。
2. 持锁方 3s 提交 → 等待方成功（记录实测等待时长）。
3. **B2 矩阵第三行验证**：触发 libsql `client.transaction()` 后，**分别读回两个连接**——事务句柄连接 `PRAGMA busy_timeout`（预期 5000）与事务后 `client.execute` 懒新建连接（预期 0）；按 B2 行动项流程走完留档。
4. 两进程一致性：进程 A 持写锁，进程 B readOnly 执行 `backup()` → 预期 B 成功。
   - **backup 读锁表述**：官方 backup 文档——**复制步骤期间持有源库读锁，增量步骤之间释放**。即 backup 全程可能多次短时持读锁；WAL 下读锁不阻塞写方，但回滚模式下长 backup 会挡写。验收动作 = 按实际步骤/事务**测量读锁持续时间**（持写锁方观测读锁竞争、或 SQL 层观察），不拿「Payload 查询都是短语句」当天然保证。
5. **备份期间并发提交的语义**：官方 backup 文档 3.1 节——源库被外部连接修改时 backup 会重启复制。**定稿语义：快照得到「某一已提交状态」的一致视图；运行期间的新提交可能纳入、不保证纳入到发起或返回的精确时点；稳定的业务时点只能由停写排空（c7）提供**。
6. 反向读-写：delete 模式 vs WAL 模式各一遍——A 持读挂起，B 写。WAL 下 B normally 立即成功（第 9 节 BUSY 例外场景单独记录观测）。

### c4. 配置读回矩阵（B2 矩阵的实测落点）

以 B1/B2 配置启动本地 Payload，逐行跑 B2 矩阵（第三行两个连接分别读回），读回每行 journal_mode/busy_timeout/journal_size_limit/synchronous 实测值并记录；重点：**已 WAL 库重连后 journal_size_limit 读回 -1**（选项 A 的既有事实，记录为已知状态而非缺陷）。

### c5. 热 WAL 四组合诊断（限定前提，不截断源 WAL）

实验前提固定：WAL 存在且为热（持有进程 `kill -9` 制造——kill -9 仅限本 drill）、库文件权限 0444（**db 与全部侧文件同权限**）、备份进程与死者**同用户**、同主机本地文件系统。

四组合 = {`-shm` 在, `-shm` 缺} × {目录可写, 目录只读}，逐格跑 `createBackup`：

- 预期：「缺 -shm + 目录只读」复现 `SQLITE_CANTOPEN`；其余格成功或 SQLite 自行 recovery（逐格记录 errcode）。
- 权限验证（v5 措辞分平台）：逐格记录 **ACL 与有效权限**（`ls -le` / `stat`），并确认测试进程**非 root 且无权限绕过位**——Linux 注意 capabilities（如 `CAP_DAC_OVERRIDE` 使 root 绕过读检查造成假阴性）；**macOS 的 root 权限语义与 capabilities 不同，Linux 措辞不套用于 macOS 平台结论**，各平台按各自语义验证「只读」真的生效。
- 处置：仅当诊断结论是「目录权限/属主错误」时，修部署条件（恢复目录可写、运行用户正确），修好后 backup.ts 仍以 `readOnly: true` 打开备份。不引入自动可写重开逻辑、不截断源 WAL。
- 证据保留：任一格失败必须记录失败时**连接身份（euid/进程）、源路径、文件权限位与 ACL、errcode/extended errcode**。
- 其余 drill 一律正常关闭连接。

### c6. 切换演练矩阵（staging 目录模拟）

**调度竞态防护**：停写顺序——① **先阻止一切新写入源启动**（停应用服务、停 cron、**导入启动设闸门**——见下）；② **再等已在执行的 cron/脚本正常结束**（不打断，等退出）；③ **最后确认无连接/持锁者**并维持禁写至复制完成。确认手段：`lsof <db路径>`（注意 **lsof 对目录不递归**，media 目录须经验证的递归检查补充）；区分 `lsof` 的**无匹配退出码 / 权限不足（部分输出+非零）/ 命令失败**，三种情况不得混为一谈。
- **导入闸门**：不是「查看导入是否正在运行」，而是窗口期内**对导入启动建立经测试的阻断并持续验证**（v7 修订：v6 的「chmod 000 / 移除 script 入口 = 物理阻断」过度——root 可读 000 文件、删 script 不阻止直接 `payload run`/Node 调用、权限可能被部署 checkout 恢复）。闸门要求：① 限定**经测试的实际运行账号与所有入口**（package.json script、`payload run scripts/import-local-design.ts`、任何直接 Node 调用路径）；② 用**该运行账号**做**两段式负向启动验证**（先证明该账号工具链可用，再要求失败明确命中被阻断入口——见 c7 检查单第 1 条）；③ 维护窗口内**持续有效**（快照完成前复验一次，防被部署动作恢复）；④ 记录原权限/入口状态以便恢复。设/撤检查命令见 c7 检查单第 1 条（runbook 收录）。

1. **首次切换（从 DELETE 起）**：DELETE 模式仿真 `data/`；完成上述停写排空后按 deploy.sh 同序手动执行：快照 → `payload migrate` → build。
   - 预期：migrate 进程初始化适配器时日志出现 `[db-sqlite] Enabling WAL mode...`；读回 journal_mode=wal、synchronous=FULL、journal_size_limit=67108864。
2. **已 WAL 重启**：**正常关闭**全部连接后重启应用，读回 journal_mode 仍为 wal（持久性确认）。预期**不以「`ls` 见到 -wal/-shm」为准**——最后连接正常关闭时侧文件可消失（checkpoint + 删除），是健康行为。
3. **备份还原**：真实入口 create + verify（c1 第 8 条脚本入口）+ restore 到全新目录，sqlite3 CLI 实测数据、integrity_check、foreign_key_check。
4. **显式切回 DELETE**：按 B1 回滚顺序（撤配置 → 停 cron → 正常关闭全部连接 → 唯一连接 `PRAGMA journal_mode=DELETE;`）→ 确认返回 delete、侧文件消失 → c1 全项重过。
- 每项结束读回 journal_mode + integrity_check + foreign_key_check 并留档。

### c7. 备份语义边界与验证前置（含 deploy.sh 外部检查单）

- **备份语义（定稿）**：快照 = 某一已提交状态的一致视图（c3 第 5 条）；DB 快照与 media 拷贝之间有时间差；`manifest.json` **只证明字节级一致**——结构/业务一致性另靠 `integrity_check`、`foreign_key_check`、数据断言与引用清单。
- **引用验证的正确做法**：读 `media.filename` 与 **`media.sizes.*.filename`**（`src/payload-types.ts:246/254/262` 每档有独立 filename 字段，**不从档位名称推导**；`sizes` 整体与各档 filename **均可空**）——**只检查实际存在且 filename 非空的档位**逐条验存在 + hash；**hash 的比较对象是「已验证快照的 manifest.json 中对应条目的 sha256」，逐条相等才算一致，不以「能算出 hash/打印输出」为一致依据**；「配置要求生成但缺失的档位」与「库中无行、目录有多余的文件」**分两列清单**，不与彼此混淆；另跑 `foreign_key_check`。
- **停写排空是硬前置，且 deploy.sh 没有此控制**：停写排空必须在**备份开始前**完成并**维持至 DB 与 media 拷贝都结束**（README.md:28 落地为可执行检查单）。deploy.sh 快照步骤之前不自动执行停写——**外部检查单**（部署操作人执行，drill 时演练，含调度竞态顺序与导入闸门）：
  1. **先阻止新写入源**：`systemctl stop yyh`（或 pm2 stop）；注释 cron 的 archive:backup scheduled 行；**设导入闸门**——具体实现与检查命令列入实施 runbook（v6 要求可执行，非口头禁止；v7 修订实现方式与失败语义；v8 修订负向验证与 grep 退出码）：
     - 实现：阻断**经测试的运行账号**的全部导入入口——临时收紧 `scripts/import-local-design.ts` 权限并**同时**在部署侧禁止触发（如临时移除 `package.json` 的 `import:local-design` script 行）。`chmod 000` 或删 script 单独使用**不算**物理阻断（root 可读 000、删 script 不阻止 `payload run`/直接 Node 调用、权限可能被 checkout 恢复），两者合并 + 下方两段式负向验证才算——且「算」的标准是下述具体检查通过，不是任意非零退出；
     - **两段式负向启动验证**（均以**指定运行账号**执行，非当前 shell 账号；用 `sudo -n` 避免等待认证；**runbook 固定绝对工具路径与明确隔离 env，不用 `PATH=$PATH`**——正控、负控用**相同账号 / 工具链 / 隔离 fixture**，仅入口不同）：
       1. **正控**：先验证该账号在同一工具链下能运行等价命令且环境完整——探针用**只读、无副作用**的入口：`pnpm payload run scripts/archive-backup-verify.ts help`（**裸词 `help`，不是 `--help`**——实测 `payload run ... --help` 被 payload CLI 的 minimist 吃掉 flag，脚本收到空参数走 usage 分支 exit 1（证据 `help-flag.log` vs `help-positional.log`）；前提：实施时的 verify 脚本须支持无副作用的 `help`，见 c1 第 8 条）。预期**成功**。失败说明问题与闸门无关（sudo 认证、工具绝对路径错误、cwd/env/依赖错误），修到正控通过再测闸门；
       2. **负控**：同一账号 / 工具链 / 隔离 env 下 `pnpm payload run scripts/import-local-design.ts </dev/null` 预期失败，**且失败原因必须明确命中被阻断入口**——可接受：指定文件的 `EACCES`/permission denied、明确的闸门拒绝信息；**不可接受**（判闸门未建立，修后重测）：上述与闸门无关的非零原因；
       3. **负控意外成功**：绝不允许在真实数据上探测——若导入真的启动了，立即停止并按事故处理（真实导入不是无害探针）。预防：负控执行前把 env 指向**隔离 fixture**（`APP_ENV=test`、`CONTENT_SOURCE=payload`、`DATABASE_URL`/`MEDIA_DIR` 指临时目录、独立 secrets），即使闸门失效也不触及真实数据；
     - 设闸门检查（**以指定运行账号执行**，**失败即中断部署**）：
       ```sh
       sudo -n -u <运行账号> -- sh -c '
         test -f package.json || { echo "package.json missing"; exit 1; }
         test -r package.json || { echo "package.json unreadable by runtime account"; exit 1; }
         test ! -r scripts/import-local-design.ts || { echo GATE-MISSING; exit 1; }
         grep -q "import:local-design" package.json; G=$?
         if [ "$G" -eq 0 ]; then echo GATE-MISSING; exit 1; fi
         if [ "$G" -ge 2 ]; then echo "grep error (exit $G)"; exit 1; fi   # 文件不可读等错误，与「无匹配」(1) 不混淆
         echo GATE-SET
       '
       ```
     - 持续有效复验：快照完成前以运行账号重跑一次负控（防部署动作恢复权限/入口）；
     - 撤闸门检查（与**预先记录的原状态**比较；变量经**位置参数显式传递**——单引号内层脚本读不到外层变量、sudo 还清理环境，v8 实跑证实拿到空值；不强制原本不存在的 package script 必须存在）：
       ```sh
       # 设闸门前已记录三个原状态值：ORIG_SCRIPT_MODE（八进制权限位，如 644）、
       # ORIG_HAS_ENTRY（0=原无入口, 1=原有入口）、ORIG_SCRIPT_READABLE（0/1，原状态运行账号是否可读）
       # 前置约定（runbook 写明）：正常运行状态下脚本必须可读——若记录到 ORIG_SCRIPT_READABLE=0，
       # 说明设闸门前状态本身异常，本次部署不得继续，先人工恢复再谈撤闸门。
       sudo -n -u <运行账号> -- sh -c '
         MODE="$1"; ENTRY="$2"; READABLE="$3"
         # 1) 位置参数格式校验：不合法即失败，防止后续分支都不进误通过
         echo "$MODE" | grep -qE "^[0-7]{3,4}$" || { echo "bad ORIG_SCRIPT_MODE: $MODE"; exit 1; }
         case "$ENTRY" in 0|1) ;; *) echo "bad ORIG_HAS_ENTRY: $ENTRY"; exit 1;; esac
         case "$READABLE" in 0|1) ;; *) echo "bad ORIG_SCRIPT_READABLE: $READABLE"; exit 1;; esac
         [ "$READABLE" = "1" ] || { echo "original state was unreadable; refuse to proceed"; exit 1; }
         # 2) 脚本绝对路径 + 可读性（按原状态：约定原可读，故撤后必须可读）
         ROOT="<项目根绝对路径>"
         SCRIPT="$ROOT/scripts/import-local-design.ts"
         PKG="$ROOT/package.json"
         test -r "$SCRIPT" || { echo "script not restored"; exit 1; }
         # 3) stat：GNU/BSD 两种都失败必须显式中断，不只靠与变量比较
         M=$(stat -c %a "$SCRIPT" 2>/dev/null)
         if [ -z "$M" ]; then M=$(stat -f %Lp "$SCRIPT" 2>/dev/null); fi
         if [ -z "$M" ]; then echo "stat failed on $SCRIPT"; exit 1; fi
         [ "$M" = "$MODE" ] || { echo "script mode $M != recorded $MODE"; exit 1; }
         # 4) package.json 入口状态与原记录比较；grep 退出码 1 = 无匹配（可接受），>=2 = 错误（中断）
         grep -q "import:local-design" "$PKG"; G=$?
         if [ "$G" -ge 2 ]; then echo "grep error (exit $G)"; exit 1; fi
         if [ "$ENTRY" = "1" ] && [ "$G" -ne 0 ]; then echo "entry missing but recorded as present"; exit 1; fi
         if [ "$ENTRY" = "0" ] && [ "$G" -ne 1 ]; then echo "entry state changed (G=$G)"; exit 1; fi
         echo GATE-CLEARED
       ' gate-check "$ORIG_SCRIPT_MODE" "$ORIG_HAS_ENTRY" "$ORIG_SCRIPT_READABLE"
       ```
     - 恢复时按预先记录的原权限/入口状态还原（stat 位 + script 行有无）；各项记录进部署记录。
  2. **再等在执行者退出**：观察已有 cron/脚本正常结束；
  3. **确认无连接**：`lsof <db路径>` 无输出（区分退出码语义），media 目录递归检查；`systemctl is-active` = inactive；
  4. 执行快照 → 按 c1 第 8 条 verify → 才允许 migrate/build；
  5. 完成后恢复 cron、撤导入闸门、启动服务。
- **Mac 侧拉取**：唯一验收口径 = **拉取已验证快照目录**（archive:backup 产物 + verify 通过记录）；需要更新鲜数据时走「协调冻结快照」（按上面检查单停写 → 快照 → 拉取 → 恢复服务）。无第三条通道。
- 验证三要素每次必做：读回连接参数、integrity_check + foreign_key_check、引用清单（`filename`/`sizes.*.filename` 实际存在档位逐条）。

### c8. 自动化落点与验收命令（逐命令可执行）

验证通过后把 c2/c3/c5 非破坏性断言沉淀为 `tests/integration/cms/backup-wal.test.ts`（vitest，参考 `backup.test.ts`）。**以下命令逐条跑通并留存输出（命令、stdout/stderr、退出码）**：

```sh
# 1. 运行时版本（payload 包受 exports 限制，不能用 require('payload/package.json')）
node --version                      # 预期 v24.22.3
node -e "const fs=require('fs'),path=require('path');let d=path.dirname(require.resolve('payload'));for(;;){const f=path.join(d,'package.json');if(fs.existsSync(f)&&JSON.parse(fs.readFileSync(f,'utf8')).name==='payload'){const p=JSON.parse(fs.readFileSync(f,'utf8'));console.log(p.name,p.version);break}d=path.dirname(d);if(d==='/')throw new Error('payload package.json not found')}"
# 注意：payload --version 不是支持的命令（dist/bin/index.js:41-42 将空 script 当未知脚本）；若误跑，记录原命令的非零退出码

# 2. SQL 引擎版本（node:sqlite 侧）
node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(':memory:');console.log(JSON.stringify(d.prepare('select sqlite_version() v, sqlite_source_id() s').get()))"
# 注明：node:sqlite 查到的版本（实测 3.54.1）仅证明 Node 自带引擎——它 >= 修复版 3.51.3 与 libsql 链无关，
#       不代替第 4 条的 libsql 采证；注意与「修复版本号 3.51.3」区分，勿混淆两个引擎的版本号。
sqlite3 --version                   # drill 造数方 CLI 版本

# 3. libsql 链逐层解析（pnpm 下根项目 require.resolve 传递依赖不保证可达：
#    从 adapter 入口建 createRequire 逐层解析；不写死 darwin-arm64）
node -e "
const { createRequire } = require('module')
const adapterRequire = createRequire(require.resolve('@payloadcms/db-sqlite'))
const clientEntry = adapterRequire.resolve('@libsql/client')
const clientRequire = createRequire(clientEntry)
const libsqlEntry = clientRequire.resolve('libsql') // JS 包装入口，不是 native
const libsqlRequire = createRequire(libsqlEntry)
console.log('client:', clientEntry)
console.log('libsql(js):', libsqlEntry)
"

# 4a. native .node 定位 + hash（用 libsql 实际加载逻辑 @neon-rs/load 的 currentTarget()
#     确定平台包，解析到实际 .node；检查后缀与存在性；失败非零退出，不用 JS 路径兜底）
node -e "
const { createRequire } = require('module')
const { execFileSync } = require('child_process')
const fs = require('fs'), path = require('path')
const adapterRequire = createRequire(require.resolve('@payloadcms/db-sqlite'))
const clientRequire = createRequire(adapterRequire.resolve('@libsql/client'))
const libsqlRequire = createRequire(clientRequire.resolve('libsql'))
const { currentTarget } = libsqlRequire('@neon-rs/load')
const target = currentTarget()
const pkgEntry = libsqlRequire.resolve('@libsql/' + target)
let dotNode = pkgEntry
if (!pkgEntry.endsWith('.node')) {
  const candidate = path.join(path.dirname(pkgEntry), 'index.node')
  if (fs.existsSync(candidate)) { dotNode = candidate } else { console.error('cannot locate .node for target ' + target); process.exit(1) }
}
if (!dotNode.endsWith('.node') || !fs.existsSync(dotNode)) { console.error('invalid native file: ' + dotNode); process.exit(1) }
console.log('platform target:', target)
console.log('native:', dotNode)
console.log(execFileSync('shasum', ['-a', '256', dotNode], { encoding: 'utf8' }).trim())
"

# 4b. libsql client SQL 采证（node:sqlite 查询不能代替 libsql 采证；占位路径换真实临时目录；
#     查询失败非零退出；close 放 finally 且兼容返回值）
TMPD=$(mktemp -d)
node -e "
const { createRequire } = require('module')
const path = require('path')
const r = createRequire(createRequire(require.resolve('@payloadcms/db-sqlite')).resolve('@libsql/client'))
const { createClient } = r('@libsql/client')
const c = createClient({ url: 'file:' + path.join(process.argv[1], 'evidence.db') })
;(async () => {
  try {
    const res = await c.execute('select sqlite_version() v, sqlite_source_id() s')
    console.log(JSON.stringify(res.rows[0]))
  } catch (e) {
    console.error('libsql query failed:', e.message)
    process.exitCode = 1
  } finally {
    await Promise.resolve(c.close && c.close()).catch(() => {})
  }
})()
" "$TMPD"
echo "libsql-evidence exit=$?"

# 5. strings 仅作线索：先保存原始输出并记录退出码，再精确整行匹配（不用管道尾 tee 掩盖失败）
#    NATIVE_PATH = 第 4a 段输出 "native:" 行的 .node 路径
strings "$NATIVE_PATH" > strings-raw.txt
STRINGS_EXIT=$?; echo "strings exit=$STRINGS_EXIT"
grep -a -xE '[0-9]+\.[0-9]+\.[0-9]+' strings-raw.txt
GREP_EXIT=$?; echo "grep exit=$GREP_EXIT（1 = 无整行匹配，属正常结果，须如实记录）"
# 完整原始输出（strings-raw.txt）随证据留档，不得丢弃

# 6. 集成测试（实证形式；$? 在命令后直接保存，echo 只作展示不影响记录）
pnpm exec vitest run --config vitest.integration.config.ts tests/integration/cms/backup-wal.test.ts
TEST_EXIT=$?; echo "vitest exit=$TEST_EXIT"
```

**执行证据（2026-12-29，thresher worktree，macOS arm64，依赖 `pnpm install --frozen-lockfile` 后）**：

| 段 | 命令要点 | 退出码 | 输出摘录 |
|---|---|---|---|
| 1 | payload 版本定位脚本 | 0 | `payload 3.94.2`（node v24.22.3） |
| 2 | node:sqlite `sqlite_version()` | 0 | `{"v":"3.54.1","s":"2026-10-16 14:45:20 555e07ef…"}`；CLI `sqlite3 3.51.1` |
| 3 | libsql 链逐层解析 | 0 | client=`@libsql+client@0.14.0/.../lib-cjs/node.js`；libsql(js)=`libsql@0.4.7/.../index.js` |
| 4a | currentTarget + resolve + shasum | 0 | target=`darwin-arm64`；native=`@libsql+darwin-arm64@0.4.7/.../index.node`；`sha256=8b8eccb0ec75e0ea9166e2862d090d770bca88a80283d651dec38bb240daa8c7` |
| 4b | libsql SQL 采证 | 0 | `{"v":"3.45.1","s":"2024-01-30 16:01:20 e876e51a0ed5c5b3126f52e532044363a014bc594cfefa87ffb5b82257ccalt1"}`（libsql fork source_id，含 `alt1` 后缀） |
| 5 | strings → 原始文件 + 整行匹配 | strings=0 / grep=**1** | 原始文件 5196 行；**精确整行匹配 0 行**——该 native 的版本串嵌在二进制行内、无独立整行，strings 不能作版本证明（实证，与 d1 口径一致） |
| 6 | vitest 实证命令 | 1（当前预期） | `No test files found`——测试文件实施时才创建；命令形式已验证可用，退出码如实记录 |

**v6 修正说明**：第 3 段 `# JS 包装入口` 非法注释（`#` 是 JS 语法错误）改 `//`；第 4a 段补 `require('path')` 并经 `currentTarget()` 实际平台定位（v5 写死 darwin-arm64，未实现）；第 4b 段占位路径改 `mktemp -d` 真实目录、补 catch 非零退出与 finally close（**v7 修正表述**：`close()` 返回 undefined 本身不抛错，改进点是 finally 关闭 + 兼容 undefined 返回值）；第 5 段改两段式留档（**v7 修正**：退出码先存变量再打印，`echo "\$?"` 只会输出字面量；grep 无匹配返回 1 的值由独立采证记录，不依赖该 echo）；第 6 段退出码先存后用。

**平台证据区分**：上述 native 采证在 Mac（darwin-arm64）与生产平台（Linux x64）**各自执行、各自留档**；**Mac native 不能代替生产构建证据**——d1 的修复证明以生产平台那次 libsql SQL 查询（`sqlite_version()`/`sqlite_source_id()`）与厂商回补证据为准。

## d. 依赖清单

### d1. 阻塞项与前置条件

| 项 | 状态 | 说明 |
|---|---|---|
| Payload 适配器支持 busyTimeout/wal | **已具备，无需升级** | `@payloadcms/db-sqlite@3.94.2`（`dist/types.d.ts:49,51`、`dist/connect.js:11-21`）。`file:` URL 约束仅作用于 `wal` 选项（`dist/index.js:33`），busyTimeout 不受此约束 |
| **libsql 链 WAL-reset 修复证据（生产前置）** | **未闭环（Mac 侧已采证，生产平台待采）** | 官方 sqlite.org/wal.html#the_wal_reset_bug：受影响 3.7.0–3.51.2，修复 3.51.3，回补分支 3.44.6/3.50.7。本仓库依赖链：`@libsql/client@0.14.0` → `libsql@0.4.7` → 平台 native。**Mac 侧实测（2026-12-29，c8 命令块真实执行）**：native sha256=`8b8eccb0…`，libsql SQL 实测 `sqlite_version()=3.45.1`、`sqlite_source_id()=2024-01-30 16:01:20 e876e51a…ccalt1`（fork source_id）；strings 整行匹配 0 行（不能作版本证明，实证）。**状态表述：版本基线落入上游历史受影响范围，fork 补丁状态尚未证实**——不能据版本大小推断 libsql fork 继承了修复；**生产平台（Linux x64）须按 c8 同组命令重新采证，Mac 证据不代替生产**。**采证要求**：完整记录命令、stdout/stderr、退出码、实际 native `.node` 路径、平台、文件 hash（c8 第 3-5 条）；版本与 source_id **以 libsql client SQL 查询为准**；修复证据 = libsql 回补提交 hash / 厂商发行说明 + 生产平台 SQL 实测。**不能只升 `@libsql/client` 假定 native 有修复**。生产前置 = 修复证据 + c 节验收同时满足 |
| node:sqlite `backup()` 能力 | **已具备** | Node 24.22.3；语义按 c2/c3 定稿口径验收 |
| Mac 侧拉取脚本 | **待确认（外部阻塞）** | 验收口径唯一：拉取已验证快照目录（c7） |
| 线上 `data/yyh.db` 当前 journal_mode / 文件系统类型 | 待确认 | 预期 delete；同时确认 db 所在卷为支持共享内存的本地文件系统 |

### d2. 与 HIY-68（release 软链切换）的先后关系

HIY-70 先于 HIY-68 第二步，门槛 = d1 修复证据 + c 节隔离实测全过 + 一个备份周期观测。

### d3. 上线窗口要求

- 停写排空检查单（c7，含调度竞态顺序与导入闸门）在每次含快照的部署执行；deploy.sh 不自动执行也不声称天然安全。
- **首次切 WAL 需排他窗口**：`PRAGMA journal_mode=WAL` 首次执行需获得锁，安排在停写窗口内由 migrate 进程完成；观察 journal_size_limit 首连 67108864、重连 -1（选项 A 既有事实，留档）。
- 落地后首个部署窗口附加：Enabling WAL 日志、读回四参数、integrity_check + foreign_key_check、管理端保存一张图片、真实入口 create + verify、`-wal` 大小基线记录（并启动 B1 监控频率）。

## e. 分工边界

| 范围 | 归属 | 说明 |
|---|---|---|
| 连接参数（WAL / busy_timeout）、备份链路、导入幂等（B3） | **HIY-70（本文档）** | 不做文件删除补丁 |
| 双语字段校验（alt/caption 等语言完整性校验规则与 hooks） | **PR #5** | B3 不启全局事务是**本期的范围决策**（见 B3 前提三点理由），不声称嵌套写与事务的普遍兼容性结论；**合流后跑 PR #5 真实 hooks 重验** |
| 替换/裁剪的图片磁盘写入与旧文件回收 | **HIY-73** | 早期校验沿用 PR #5 同一套；**若改动 pinned 包或 lockfile（含 libsql 链），须重核 d1 证据** |
| 文件删除/回收逻辑 | HIY-73 | B3 撤掉「失败自动删媒体」，回收不在本方案 |

## 附：文件索引

| 文件 | 关注点 |
|---|---|
| `src/payload.config.ts:65-69` | WAL / busy_timeout 配置点（B1/B2） |
| `node_modules/@payloadcms/db-sqlite/dist/connect.js:11-21` | busy_timeout 设于 connect；journal_size_limit 仅切换时设（B1 取舍证据） |
| `node_modules/@payloadcms/db-sqlite/dist/index.js:33,46,61` | file: 约束仅 wal；size 默认 67108864；busyTimeout 默认 0 |
| `node_modules/@libsql/client@0.14.0/lib-esm/sqlite3.js:123-127,160-164` | transaction() 交还原连接、`#db=null`、懒新建连接（B2 timeout=0 路径机制，v5 已核实） |
| `src/lib/payload/backup.ts:60-74` | createBackup：readOnly + `backup()`；备份退出不驱动 checkpoint |
| `src/lib/payload/backup.ts:27-30,76-80` | manifest sha256 链路（只证字节一致，不证引用——c7） |
| `src/lib/payload/scheduled-backup.ts:7-22` | 快照先 verify 后 rename，staging 原子落盘 |
| `scripts/archive-backup.ts:8-15` | create/scheduled/restore 入口；无 verify 子命令，验收脚本 c1 第 8 条 |
| `scripts/deploy.sh:141-152` | 快照→迁移顺序正确，但无停写控制（c7 外部检查单） |
| `scripts/lib/import-local-design.ts:28-45` | 图片多步写库 + 丢 alt 机理 + B3 修复点 |
| `src/migrations/20261226_162208_media_rights_optional.ts:49-71` | 现唯一 busy_timeout 使用者；原生 BEGIN 不转移连接（ts:51-54） |
| `src/lib/env.ts:7-27` | 隔离 env 强制项（APP_ENV/CONTENT_SOURCE/DATABASE_URL/MEDIA_DIR） |
| `src/payload-types.ts:232,246,254,262` | media.filename 与 sizes 各档 filename 字段（均可空——c7 引用验证数据源） |
| `tests/integration/cms/backup.test.ts` | 现有备份集成测试 |

## 修订记录

### 复审（2026-12-29，PR #17 独立复审：P1 阻断 + R3/R4 残留）

1. **P1（阻断，R2 修复引入的回归）**：`recordIntent` 原先吞掉意图日志落盘异常（只记 failures 不抛错），pending-create 落盘失败（ENOSPC/EACCES）后仍继续 create 并最终返回成功 ID，违反「意图落盘后才 create」与「任何阶段失败不返回成功 ID」。修复：记入失败汇总后**重新抛错**（保留原 code）；补两例正式故障注入测试（pending 落盘失败不调用 create；后续阶段日志失败不返回成功 ID）。
2. **R3 追加**：上述两例日志故障注入并入 B3 故障注入矩阵（单测 17 例）。
3. **R4/D2b 残留**：「直接调用 client.transaction 可达」不是 Payload 真实调用链——补源码依据（db-sqlite `dist/index.js:103`：未设 `transactionOptions` 时 `beginTransaction` 为返回 null 的默认值 → Drizzle 事务入口不接线 → 本期正常操作未证实可达该路径，列为后续观察项，触发条件与复验口径写明）。
4. **证据/文档**：d3-hot-wal-rerun 补逐格目录权限/ACL 与扩展码记录；实施期修订清单改为准确清单（含 B2 行动项处置与 R1–R4，不再称「差异仅 help」）；历史修订条目中 `--help` 标注为历史留痕。

### v9 → 实施修正（2026-12-29，PR #17 独立评审 R1–R4 驱动；非评审轮次修订）

> **实施期修订清单（相对 v9 定稿副本）**：本提交副本相对评审定稿副本有以下实施性改动，两副本不逐字节一致——① c1 第 8 条与 c7 正控探针的 `--help` 改为裸词 `help`（payload run 只透传位置参数，实测 `--help` 走 usage 分支 exit 1）；② B2 第三行行动项补处置记录（见 B2 节，含源码级调用链依据）；③ 文末新增本节及 R1–R4 修订说明（复审轮）；④ 个别行号/措辞随上述改动同步。其余内容与 v9 定稿一致。

1. **R1**：恢复扫描对 `pending-create` 不再无条件跳过——先按 filename+双标记查库核归属：无记录保留待建、有归属记录按正常恢复补齐/verified、无归属或来源未知明确报告入失败汇总。
2. **R2**：B3 全阶段统一异常捕获——`findExisting`/`readAlt` reject、意图日志落盘异常均记入失败汇总；`ImportFailure` 扩展 `id`/`locale`/`code` 字段并去重（`collectFailures`）；「任何阶段都有记录」成立。
3. **R3**：验收材料修正——间隙矩阵改为逐格真实注入（含「create 已提交但响应丢失」场景：写库成功再抛错）+ 失败不传播断言（缓存/entry.images 不含失败 ID）；热 WAL 测试前提修为真 0444（db+侧文件）+ SIGKILL，并重采 CLI 原始记录。
4. **R4**：runbook 校正——c7 正控探针改裸词 `help`（附实测 flag/裸词对照）；D1 篡改 restore 负控重采（exit=1，原 exit=0 为采集缺陷非 CLI 丢码）；D7 实为 11 场景（计数更正）；D2b 补操作序列 + 两连接分别读回 + 第三行行动项处置记录（见 B2 节）。

### v8 → v9（按 v8 闸门终审：仅撤闸门检查未关闭，评审 fixture 实跑证实）

1. **撤闸门变量传递（修订点 1）**：单引号内层脚本拿不到外层 `ORIG_*`（sudo 清理环境，实跑空值）——改显式位置参数：`sudo -n -u <账号> -- sh -c SCRIPT gate-check "$ORIG_SCRIPT_MODE" "$ORIG_HAS_ENTRY" "$ORIG_SCRIPT_READABLE"`，内层从 `$1/$2/$3` 取值，并**先验证格式**（MODE 八进制 3-4 位、ENTRY/READABLE 只接受 0/1，不合法即 exit 1——防两分支都不进误通过）。
2. **stat 兜底（修订点 2）**：GNU（`stat -c`）/ BSD（`stat -f`）都失败必须显式 `exit 1`，不只靠与变量比较；脚本与 package.json 路径绝对化（`ROOT=<项目根绝对路径>`）。
3. **可读性按原状态（修订点 3）**：前置约定写入 runbook——正常原状态脚本必须可读（`ORIG_SCRIPT_READABLE=1`）；记录到 0 说明设闸门前状态异常，本次部署不得继续；撤闸比较按记录执行，不强制「必须可读」的单一形态。
4. **正控探针与 env（修订点 4，历史记录）**：此处 `--help` 为 v9 当时的写法——实施期已改为裸词 `help`（见 c7 第 215 行与实施期修订清单），本节保留原文仅作历史留痕；`PATH=$PATH` 不等于部署 PATH——runbook 固定**绝对工具路径 + 明确隔离 env**（含 `APP_ENV`/`CONTENT_SOURCE`），正负控用相同账号/工具链/隔离 fixture，仅入口不同。

### v7 → v8（按 v7 终审：仅「导入闸门」部分关闭，修订此节）

1. **负向验证改两段式（修订点 1/2/5）**：「任意非零退出 = 闸门有效」错误（sudo 认证失败、pnpm 不在 PATH、cwd/env/依赖错误都非零但与闸门无关）——改为：① 正控先验证运行账号在同一工具链 + 完整环境下能成功运行等价只读命令；② 负控要求失败原因**明确命中被阻断入口**（指定文件 EACCES/permission denied 或明确闸门拒绝），与闸门无关的非零判「闸门未建立」；③ 负控若意外成功按事故处理，且执行前 env 必须指向隔离 fixture（独立 DATABASE_URL/MEDIA_DIR/secrets），真实导入不作无害探针；④ `sudo -n` 避免等待认证，cwd 与 PATH 明确为部署实际值。
2. **检查以指定运行账号执行（修订点 3）**：设/撤闸门检查均经 `sudo -n -u <运行账号>` 执行，非当前 shell 账号。
3. **grep 退出码区分（修订点 4）**：先验证 package.json 存在且运行账号可读；保存 grep 退出码，**只接受 1 = 无匹配（入口已移除）**，≥2（含文件不可读错误）失败中断；撤闸门与预先记录的原状态（ORIG_SCRIPT_MODE/ORIG_HAS_ENTRY）比较，不强制原本不存在的 package script 必须存在。
4. 「两者合并 + 负向验证才算」补上述具体检查标准（修订点 5），明确非任意非零即可。

### v6 → v7（按 v6 裁决：3 处局部修订）

1. **c8 退出码（①）**：第 5 段 `echo "grep exit=\$?"` 输出字面量——改 `GREP_EXIT=$?` 先存后打（strings 同理 `STRINGS_EXIT`）；证据表第 5 行的 grep=1 值维持独立采证结论，不由该 echo 提供；删「裸 `c.close()` 返回 undefined 会炸」的不准确表述（裸调用返回 undefined 不抛错），保留 finally 关闭 + 兼容 undefined 的改进点。
2. **首周告警口径（②）**：第 2 条限定为「首周不启用**倍数阈值**」，连续增长检测始终生效（消除与第 3 条的矛盾）；第 3 条「首周只告警不处置」标注为运行选择，并明确**紧急容量事件（磁盘紧张/-wal 威胁磁盘）不受首周限制、始终升级处置**。
3. **导入闸门（③）**：v6「chmod 000 / 删 script = 物理阻断」撤销——root 可读 000、删 script 不阻止 `payload run`/Node 直接调用、权限可被部署 checkout 恢复。改为四要求：限定经测试的运行账号与全部入口、以该账号负向启动验证（预期非零退出）、窗口内持续复验、记录原状态以便恢复；设/撤检查改 `if ... else exit 1` 结构——**GATE-MISSING / GATE-STILL-SET 失败即中断部署**，不打印后继续。属运维闸门验收要求，不扩大业务代码。

### v5 → v6（按 v5 裁决：B2 关闭、B3 部分、c8 未关闭——c8 各命令块真实执行后写回）

1. **B3 意图终结窗口（②）**：状态机改为 `pending-create → created → zh-written → verified`，**只有 verified 终结意图**（`created` 是中间状态，create 后 zh update 前崩溃不再漏扫）；持久化须等日志落盘（append + fsync）后才发起 create；恢复扫描 = 「所有未达 verified 的意图」；故障注入补三格间隙矩阵（pending→created / created→zh / zh→verify）。模式②影响行数改「成功恰 1、0 = 冲突、非 1 即拒绝」，删「≤1」。
2. **c8 命令块逐段真实执行修订（③，均在 thresher 执行通过）**：第 3 段非法 `#` 注释改 `//`；第 4a 段补 `require('path')`、经 `@neon-rs/load` 的 `currentTarget()` 实际平台定位 `.node`（删写死 darwin-arm64）、检查后缀与存在性、失败非零；第 4b 段占位路径改 `mktemp -d` 真实目录、补 catch 非零退出与 finally close；第 5 段改两段式（原始输出存文件 + 记录退出码，再 `grep -a -xE` 整行匹配并记录退出码，不用管道尾 tee）；第 1 段真实执行确认（`payload 3.94.2`）；第 2 段补注明 node:sqlite 实测 3.54.1 仅证明 Node 引擎、不代替 libsql 采证、勿与修复版 3.51.3 混淆；第 6 段退出码先存后用（`TEST_EXIT=$?`），不用分号+echo 吃掉退出码。命令块后附**执行证据表**（各段退出码与输出摘录：libsql SQL 实测 3.45.1 / source_id 含 `alt1`、native sha256、strings 整行匹配 0 行、vitest 当前预期 exit=1）。
3. **小修（④）**：引用验证 hash 写明比较对象 = 已验证快照 manifest.json 逐条 sha256 相等，不以「能算出/打印」为一致；监控基线写死统计量 = 首周 7 日最大值 + 零值/侧文件缺失/首周未满的判定规则 + 连续增长检测独立生效；导入闸门给具体实现（chmod 000）与设/撤检查命令，列入实施 runbook。

### v4 → v5（按 v4 文档裁决：6/9 关闭、3 项部分关闭）

1. **B2 连接归属更正（第 3 项）**：矩阵第三行改为两个连接分开读回——经核实 `@libsql/client@0.14.0` `sqlite3.js:123-127`（`transaction()` 取当前连接 BEGIN、交还原连接、`this.#db=null`）与 `:160-164`（`#getDb()` 懒新建连接），timeout=0 路径是**事务后懒新建的连接**而非事务连接，验收分别读回两者；`atomically()` 更正为「非 client.transaction 示范，原连接设 timeout 并 BEGIN，保留不改」。
2. **B3 两处（第 4 项）**：①编辑约束写死二选一——选定模式①导入期间暂停后台编辑（运维约束，runbook 宣布），写前重读明确不是冲突拒绝机制；模式②（原子条件更新+影响行数检测）仅在无法满足暂停约束时退回且须重新送审。②崩溃恢复改 pending 意图——create 前持久化 pending（filename+stage+时间戳）、成功后追加完成标记，重启扫描未完成意图并核实库中实际记录；catch 日志明确不当崩溃保证。
3. **c8 采证命令可执行化（第 8 项）**：①payload 版本改 `require.resolve('payload')` 定位包根 + fs 读 package.json 校验 name（exports 限制下原命令不可行）；②libsql 链改从 adapter 入口 `createRequire` 逐层解析（pnpm 下根项目 require.resolve 不保证可达）；③native 采证必须解析到实际加载的平台 `.node` 并 hash，定位失败即失败、不用 JS 路径兜底、不写死 darwin-arm64；④strings 精确整行匹配并保存原始输出；⑤补 libsql client SQL 查询 `sqlite_version()`/`sqlite_source_id()` 命令块（node:sqlite 不代替）；⑥「禁止导入启动」改为闸门（物理阻止启动，检查单打勾项）。
4. **小修**：监控基线改「WAL 开启后第一周逐日观测值」（原估算式注明间隔按页计不可靠）；手动 TRUNCATE 限定授权维护窗口、检查 busy 返回码、与 c5 不冲突说明；c1/c6 交叉步骤号统一（verify=第 8 条）；sizes 可空——只查实际存在且 filename 非空档位、缺失生成档位单列；c5 capabilities 措辞限定 Linux、不泛化到 macOS。

### v3 → v4（按 v3 文档裁决九条）

B1 三处（WAL reset 表述、backup 读锁、监控具体化与官方第 9 节实例）；d1 状态表述与完整采证要求；B2 行动项三步流程、约数表述、事务 API 更正；B3 失败不传播/pending 记录前身/编辑约束/范围决策理由；c1-c4 真实入口、env 强制项、两组拆分、屏障竞态；备份语义定稿与 sizes 实际 filename 引用验证；c5 ACL/非 root；c6-c8 调度竞态、payload --version 不支持、依赖解析、vitest 实证命令；e 节范围决策化。

### v2 → v3（增量复审九条）

B1 存疑闭环；WAL-reset 版本修正（3.7.0–3.51.2/3.51.3/回补 3.44.6 与 3.50.7）与实测依赖链；B2 六行覆盖矩阵；B3 可实施化；c1-c4 真实入口与隔离 env；备份三处更正；c5 限定；c6-c8 操作闭环；e 节撤旧结论。

### v1 → v2（首轮复核）

B1 journal_size_limit 语义修正 + libsql WAL-reset 前置入 d1；B2 busy_timeout 降为隔离验证初值；B3 重写为归属核实+补缺+失败记录、撤自动删媒体、不启全局事务；c 节重排 c1-c8；新增 e 节分工边界。

---

**门槛重申（v5 收口）**：① libsql native 回补构建证明（生产平台 libsql SQL 实测 + 厂商证据）；② Mac 拉取脚本确认；③ c 节完整隔离验收——三项均未完成。文档修正送原评审线复审再做裁决，通过前不实施。

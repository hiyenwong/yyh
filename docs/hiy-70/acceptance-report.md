# HIY-70 隔离验收报告（实施分支 `hiyenwong/hiy-70-sqlite-wal`）

> 日期：2026-12-29（Asia/Taipei）。环境：thresher worktree，macOS arm64，Node v24.22.3，依赖 `pnpm install --frozen-lockfile`。
> 对应方案：docs/hiy-70/sqlite-wal-busy-timeout-plan.md（v9 + 实施修正记录，已通过评审）。
> 证据目录：`docs/hiy-70/acceptance/*.txt`（命令、输出、退出码、时间戳）。
> **修订（同日晚，PR #17 独立评审 R1–R4 后）**：恢复扫描/异常捕获缺陷已修，受影响 drill 已按真前提重采（`-rerun`/`-supplement` 文件），D7 计数更正为 11 场景。

## ⚠️ 生产前置（醒目标注）

**本文档与 PR 通过 ≠ 生产放行。生产启用 WAL 的前置 = ① libsql native 回补 WAL-reset 修复的构建证明 + ② 生产平台验收同时满足。**

- libsql 链（@libsql/client 0.14.0 → libsql 0.4.7 → darwin-arm64 native）SQL 实测 `sqlite_version()=3.45.1`、`sqlite_source_id()=…e876e51a…ccalt1`，落入上游历史受影响范围（3.7.0–3.51.2），**fork 补丁状态尚未证实**（证据：`d6-c8-evidence.txt`；strings 整行匹配 0 行，不能作版本证明）。
- 上述采证为 **Mac 平台**；生产（Linux x64）须按方案 c8 同组命令重新采证，Mac 证据不代替生产。
- 生产 WAL 切换待主人另行批准；生产启用前的停写窗口/闸门/检查单按方案 c7 执行。

## 实施内容

| 项 | 文件 | 说明 |
|---|---|---|
| B1/B2 | `src/payload.config.ts:65-73` | `wal: true`（不传 journal_size_limit，synchronous 默认 FULL）+ `busyTimeout: 5_000` |
| verify 入口 | `scripts/archive-backup-verify.ts` | `verifyBackup` 入口；`help` 裸词无副作用（payload run 只透传位置参数）；失败非零退出 |
| B3 | `scripts/lib/import-local-design.ts`、`scripts/lib/import-intents.ts` | 幂等导入：三标记归属判定、只补缺失 zh alt（新建路径保留 gallerySection 原行为）、pending→created→zh-written→verified 意图状态机（append+fdatasync 先于写库；**落盘失败记汇总后必须抛错，不满足「意图落盘后才 create」不得继续**）、**全阶段统一异常捕获（含 lookup/意图落盘，失败含 id/locale/code 且去重）**、失败记录不传播成功 ID、**含 pending-create 的恢复扫描** |
| 测试 | `tests/unit/import-image-idempotency.test.ts`（17 例）、`tests/integration/cms/backup-wal.test.ts`（4 例，热 WAL 前提=真 0444+SIGKILL） | 逐格间隙注入矩阵 + 异常路径 + WAL 备份/等锁/热 WAL 四组合 |

## 质量门（R1–R4 修复后重跑）

- `pnpm lint` ✅、`pnpm typecheck` ✅
- `pnpm test:unit`：105+ passed（B3 故障注入 17 例：三格间隙逐格真实注入、create 已提交响应丢失、readAlt/findExisting 异常、失败不传播断言）✅
- `pnpm test:int`：254 passed（含 backup-wal 4 例——热 WAL 用例已按真前提 0444 db+侧文件 + SIGKILL；`archive.test.ts` 真实 Payload 引用恢复通过）✅

## 隔离 drills 证据索引

| Drill | 证据文件 | 结果 |
|---|---|---|
| D1 DELETE 基线真实入口（create/restore/拒绝路径/verify 脚本 help/篡改拒绝/integrity+foreign_key） | `d1-backup-baseline.txt`；**负控重采 `d1-negative-control-rerun.txt`** | 全部符合预期。**更正**：篡改 restore 真实退出码 = **1**（重采确认）；早前记录 exit=0 是采集缺陷（grep 管道后引用 PIPESTATUS 的复合结构），**非 CLI 丢码** |
| D2 两进程等锁三态（node:sqlite 持锁子进程自持释放 + libsql 等待方，单调时钟） | `d2-lock-wait.txt` | 态1 timeout0 → 1ms BUSY；态2 预算内释放 → 885ms 成功；态3 超预算 → 约预算后 BUSY |
| D2b B2 矩阵第三行 | `d2-lock-wait.txt`；**补采 `d2b-supplement.txt` + `d2b-sequence.mjs`** | 操作序列留证；**事务句柄连接读回 5000**（connect 设置值，BEGIN 不换连接）、**事务后懒新建连接读回 0**（已知 timeout=0 路径确证）；方案 101 行行动项处置记录已写入文档 B2 节 |
| D3 热 WAL 四组合 | `d3-hot-wal.txt`；**重采 `d3-hot-wal-rerun.txt`（真 0444 db+侧文件 + SIGKILL）** | 重采（destination 预建修正后）：仅 缺-shm+只读 → BACKUP-FAIL（errcode=14 CANTOPEN）；其余三组合 BACKUP-OK row=hot。**d3r3（终版）**：逐格目录权限（drwxr-xr-x / dr-xr-x）、文件 `-r--r--r--`、ACL 无附加项（ls -le）、扩展码 errcode=14 逐格记录，逐项满足 c5 前提。注：初版重采四组合全 FAIL 是 drill 脚本 destination 未建目录的采集缺陷，非产品行为；变量隔离（`d3-isolation.txt`，存 /tmp/hiy70-acceptance2/）佐证 |
| D4 引用验证（manifest 逐条 sha256 对账 + 多余文件单列） | `d4-reference-verify.txt` | 全部 MATCH、多余文件 (none)、integrity/foreign_key ok |
| D5 四项演练矩阵 | `d5-drill-matrix.txt` | ① DELETE 首切：Enabling WAL 日志、journal_mode=wal、synchronous=2(FULL)；同连接 size limit 67108864（日志）、重连读回 **-1**；② 已 WAL 重启未再打 Enabling、持久 wal、侧文件消失；③ 备份还原真实入口全 exit 0；④ 显式切回 DELETE、基线重跑通过 |
| D6 c8 采证全段 | `d6-c8-evidence.txt` | node 24.22.3 / payload 3.94.2 / node:sqlite 3.54.1 / native sha256=8b8eccb0… / libsql SQL 3.45.1（source_id 含 alt1）/ strings 整行匹配 0 行 |
| D7 闸门脚本 | `d7-gate-scenarios.txt` | **更正计数：实际 11 场景（S1–S6 + C1–C5），11/11 符合方案**——S1 GATE-SET(0)；S2/S3 GATE-MISSING(1)；S4 不可读(1)；S5/S6 参数格式(1)；C1 GATE-CLEARED(0)；C2/C3/C4 原状态不符(1)；C5 原状态异常拒绝(1) |
| B3 故障注入 | `b3-fault-injection.txt` | 单测 15/15（逐格间隙矩阵含 create 已提交响应丢失、同名冲突、已有翻译保留、readAlt BUSY、findExisting 失败、失败不传播、恢复扫描含 pending-create 分支） |

## PR #17 独立评审 R1–R4 修复说明

| 评审项 | 修复 |
|---|---|
| R1 恢复扫描漏 pending-create | `recoverUnverifiedImages` 对 pending-create 也先按 filename+双标记查库：无记录 left-pending、有归属记录正常补齐/verified、无归属或来源未知 reported 入失败汇总。复现用例（评审 fixture）转为正式单测 |
| R2 异常绕过失败汇总 | 全部 await 按阶段包捕获：`lookup`（findExisting/readAlt reject）、`intent-log`（落盘异常）、update/read-back 原有路径；`ImportFailure` 增 `id`/`locale`/`code`，`collectFailures` 去重 |
| R3 验收材料与宣称不符 | 间隙矩阵逐格真实注入（create 写库成功再抛错=响应丢失）；失败不传播断言（缓存/entry.images 不含失败 ID）；热 WAL 测试前提改真 0444（db+侧文件）+ SIGKILL 并重采 CLI 记录（d3-hot-wal-rerun.txt，权限位实证） |
| R4 runbook 校正 | c7 正控改裸词 `help`（附 flag/裸词实测对照）；方案文档修订记录声明与 v9 定稿副本的差异（--help→help，不逐字节一致）；D1 负控重采 exit=1（采集缺陷已查明）；D7 计数更正 11/11 |

## 复审修复（PR #17 独立复审，同日晚）

| 复审项 | 修复 |
|---|---|
| P1 阻断：recordIntent 吞落盘失败 | 记汇总后重新抛错（保留 code）；补测试：pending 落盘失败不调用 create、后续阶段日志失败不返回成功 ID（单测 17 例） |
| R3 追加 | 两例日志故障注入并入矩阵 |
| R4/D2b：调用链未证 | 源码依据：db-sqlite `dist/index.js:103` 未设 transactionOptions 时 beginTransaction 返回 null → Drizzle 事务入口不接线 → **本期正常操作未证实可达 client.transaction 路径**，列后续观察项（触发条件与复验口径写入方案 B2 节） |
| 证据/文档 | d3-hot-wal-rerun 终版补逐格权限/ACL/errcode=14；方案实施期修订清单改准确清单；历史 --help 标注为历史留痕 |

## 实测发现（已记录、不阻塞）

1. **同进程锁测试无效**：macOS POSIX fcntl 锁按进程生效，同进程两连接互不阻塞——D2 必须用两进程（方案 c3 已如此要求，实测确认）。
2. **busy wait 阻塞事件循环**：libsql 同步驱动等锁期间整个 Node 事件循环被占——生产含义：持锁方必须短事务。
3. **payload run 只透传位置参数**：flag 被 payload CLI 的 minimist 吃掉，verify 脚本 help 用裸词 `help`（已改实现并写入方案与 runbook）。
4. **采集纪律**：两次 drill 失真均为采集侧缺陷（PIPESTATUS 复合引用、destination 未建目录），已在重采文件标注并保留原记录——产品行为本身复现一致。

## 与门槛的关系

- 本报告覆盖方案 c 节 drills（本地隔离环境）。门槛三项中：① libsql 修复证据 = **未闭环（本机采证完成、生产平台待采、厂商回补证据待取）**；② Mac 拉取脚本确认 = 待运维；③ 隔离验收 = **本报告（本地部分）**。
- 生产 WAL 切换另批，待主人批准。

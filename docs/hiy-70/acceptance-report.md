# HIY-70 隔离验收报告（实施分支 `hiyenwong/hiy-70-sqlite-wal`）

> 日期：2026-12-29（Asia/Taipei）。环境：thresher worktree，macOS arm64，Node v24.22.3，依赖 `pnpm install --frozen-lockfile`。
> 对应方案：docs/hiy-70/sqlite-wal-busy-timeout-plan.md（v9，已通过评审）。
> 证据目录：`docs/hiy-70/acceptance/*.txt`（命令、输出、退出码、时间戳）。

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
| B3 | `scripts/lib/import-local-design.ts`、`scripts/lib/import-intents.ts` | 幂等导入：三标记归属判定、只补缺失 zh alt（新建路径保留 gallerySection 原行为）、pending→created→zh-written→verified 意图状态机（append+fdatasync 先于写库）、失败记录不传播成功 ID、重启恢复扫描 |
| 测试 | `tests/unit/import-image-idempotency.test.ts`（9 例）、`tests/integration/cms/backup-wal.test.ts`（4 例） | 故障注入矩阵 + WAL 备份/等锁/热 WAL 四组合 |

## 质量门

- `pnpm lint` ✅、`pnpm typecheck` ✅
- `pnpm test:unit`：95 passed ✅（含 B3 故障注入 9 例）
- `pnpm test:int`：254 passed ✅（含 backup-wal 4 例；`archive.test.ts` 真实 Payload 引用恢复通过，sizes.filename 引用链路验证）

## 隔离 drills 证据索引

| Drill | 证据文件 | 结果 |
|---|---|---|
| D1 DELETE 基线真实入口（create/restore/拒绝路径/verify 脚本 help/篡改拒绝/integrity+foreign_key） | `d1-backup-baseline.txt` | 全部符合预期，退出码如实记录 |
| D2 两进程等锁三态（node:sqlite 持锁子进程自持释放 + libsql 等待方，单调时钟） | `d2-lock-wait.txt` | 态1 timeout0 → 1ms BUSY；态2 预算内释放 → 885ms 成功；态3 超预算 → 约预算后 BUSY（实测 1073ms 含重试开销） |
| D2b B2 矩阵第三行 | `d2-lock-wait.txt` | `client.transaction()` 后懒新建连接 `busy_timeout` 读回 = **0**（已知 timeout=0 路径复现确认） |
| D3 热 WAL 四组合（热 -wal、0444、同用户 uid=501 非 root） | `d3-hot-wal.txt` | 仅 缺-shm+目录只读 → BACKUP-FAIL（unable to open）；其余三组合 BACKUP-OK，与方案 c5 判定一致 |
| D4 引用验证（manifest 逐条 sha256 对账 + 多余文件单列） | `d4-reference-verify.txt` | 全部 MATCH、多余文件 (none)、integrity/foreign_key ok |
| D5 四项演练矩阵 | `d5-drill-matrix.txt` | ① DELETE 首切：`[db-sqlite] Enabling WAL mode` 日志、journal_mode=wal、synchronous=2(FULL)、integrity ok；同连接 size limit 67108864（日志）、重连读回 **-1**（确认选项 A 既有事实）；② 已 WAL 重启：未再打 Enabling、journal_mode 持久 wal、干净关闭后侧文件消失；③ 备份还原真实入口全 exit 0；④ 显式切回 DELETE 返回 delete、侧文件消失、基线重跑通过 |
| D6 c8 采证全段 | `d6-c8-evidence.txt` | node 24.22.3 / payload 3.94.2 / node:sqlite 3.54.1 / native sha256=8b8eccb0… / libsql SQL 3.45.1（source_id 含 alt1）/ strings 整行匹配 0 行 |
| D7 闸门脚本 10 场景 | `d7-gate-scenarios.txt` | S1 GATE-SET(0)；S2/S3 GATE-MISSING(1)；S4 不可读(1)；S5/S6 参数格式(1)；C1 GATE-CLEARED(0)；C2/C3/C4 原状态不符(1)；C5 原状态异常拒绝(1) —— 10/10 符合方案 |
| B3 故障注入 | `b3-fault-injection.txt` | 单测 9/9（含三格间隙矩阵、同名冲突、已有翻译保留、create 崩溃、失败不传播） |

## 实测发现（已记录、不阻塞）

1. **同进程锁测试无效**：macOS POSIX fcntl 锁按进程生效，同进程两连接互不阻塞——D2 必须用两进程（方案 c3 已如此要求，实测确认）。
2. **busy wait 阻塞事件循环**：libsql 同步驱动等锁期间整个 Node 事件循环被占（态2 初版因释放定时器无法触发而失真，改持锁方自持释放后测得 885ms 成功）——生产含义：持锁方必须短事务，长写锁会把应用事件循环一起卡住。
3. **payload run 只透传位置参数**：`--help` 被 payload CLI 的 minimist 吃掉，verify 脚本 help 用裸词 `help`（已改实现并写入方案 c1 第 8 条）。

## 与门槛的关系

- 本报告覆盖方案 c 节 drills（本地隔离环境）。门槛三项中：① libsql 修复证据 = **未闭环（本机采证完成、生产平台待采、厂商回补证据待取）**；② Mac 拉取脚本确认 = 待运维；③ 隔离验收 = **本报告（本地部分）**。
- 生产 WAL 切换另批，待主人批准。

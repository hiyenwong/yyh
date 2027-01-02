# HIY-68 部署加固第二步：release 目录软链切换 + systemd — 执行步骤单

> 当前状态：**暂缓入窗，容量由主人另行决定，旧批次窗口顺序不构成授权。** 本次仅修订仓库，以下生产操作须另获窗口批准。
> 范围：只实施仓库侧改动（本 PR）。**合并且仅当**本步骤单在服务器上全部演练通过后，由人工按窗口执行；任何一步验证失败即触发对应回滚动作。
> 服务器：`ssh root@47.106.100.243`，应用根 `/srv/yyh`，systemd 服务 `yyh`，端口 `3000`，健康门 `http://127.0.0.1:3000/yyh/api/health`（要求 HTTP 200 且 JSON 含顶层 `"status":"ok"` 与 `"database":"ok"`）。

## 运行中生产库的操作红线（HIY-145）

- **不要对运行中服务的生产库执行 `sqlite3`**，也不要用其他脚本以读写方式打开它，`.tables` 这类只看不改的命令也算。HIY-145 修复前的版本里，只要健康检查跑过，外部进程正常关闭时会删掉服务仍在用的 WAL：之后的写入照样返回成功，重启后丢失。需要查库时，只在备份副本上做。
- 修复版本上线前，**任何重启（含部署）之前**先查服务是否正持有已删除的库文件：`ls -l /proc/[0-9]*/fd 2>/dev/null | grep 'yyh\.db.*(deleted)'`。应无输出。**有输出则不要重启、不要部署**：最近的写入可能只存在于该进程持有的已删除 WAL 里，先上报并抢救数据。

## 0. 目标结构

```
/srv/yyh/
├── repo/                 # git 检出与依赖安装（不执行 next build），由 bootstrap 迁入
├── releases/<sha>/       # 自包含构建产物（deploy.sh 写入，prune 按 keep N 清理）
├── current -> releases/<sha>   # 原子软链（ln -sfn tmp + mv -T 同目录替换）
├── data/                 # 共享状态，永不进 release：yyh.db、media/、backups/、deployed-sha
├── .env                  # 共享环境，unit 用 EnvironmentFile 绝对路径加载
└── bootstrap-backup/     # bootstrap 保存的旧 deploy.sh / 旧 unit / manifest（rollback.sh 依赖）
```

验收第一条（共享状态在软链外）由三层保证：
1. `deploy.sh` 对 `DATABASE_URL`/`MEDIA_DIR` 做解析校验：release 布局下相对路径会解析进 `current/` 软链内 → 直接拒绝退出；
2. `rsync` Staging release 时显式排除 `.git`、`data`、`.env*`；
3. 新 unit `deploy/yyh.service`：`WorkingDirectory=/srv/yyh/current`，按 `.env`、`.env.production` 顺序加载共享环境（后者覆盖前者，至少一个存在；选用文件内必须是绝对路径：`DATABASE_URL=file:/srv/yyh/data/yyh.db`、`MEDIA_DIR=/srv/yyh/data/media`）。

### CI 产物装配协议（#38 + #27）

- 生产唯一入口为 CI 预构建产物：保留 CI 打包、manifest、zero-leak 扫描、`tsconfig.build.json` 与 `env -u PUBLIC_LOCALES`。宿主 `deploy.sh` 强制同时提供 `--artifact`、`--artifact-manifest`、`--artifact-sha256`；缺项直接失败，**绝不执行宿主 `next build`**。
- 共享环境选择顺序：`ENV_FILE` → `$APP_ROOT/.env.production` → `$APP_ROOT/.env`；已有进程环境变量优先。workflow 在 `/srv/yyh/repo` 使用 Node 24，仅从共享根读取环境并输出白名单 BASE_PATH，文件缺失即失败，不能回退到 repo 的陈旧 `.env`。unit 加载 `.env` 后加载 `.env.production`；自定义 `ENV_FILE` 必须另行同步审查 unit 配置。
- 在 repo 检出并安装目标依赖后，用 `rsync -aH` 装配 `releases/.staging-<release-name>.<pid>`，排除共享状态、VCS、repo 陈旧 `.next`、`.next.staging`、`.next.prev`。直接向临时 release 的 `.next` 解包，执行 SHA256、gitSha、manifest/routes basePath、BUILD_ID 与软链五重校验；软链必须仅使用新 release 自身的 node_modules，不能指回 repo。任何失败必须早于备份和迁移。
- 五重校验通过后才执行备份和迁移，再将临时目录原子落位为最终 release，按最终路径二次检查软链，最后原子切换 current。同 SHA 重部署使用唯一后缀，不能覆写旧在线 release；deployed-sha 仍记录纯提交 SHA。旧 `.next` 双 mv 与 bundle 回滚机制已取消。
- EXIT/INT/TERM/HUP 清理临时 release、临时 current 链和已落位未激活的新 release，保留既有 current 与旧 release。首次重启失败及主健康门失败统一回指上一 release，复核旧依赖软链、重启并探测恢复；恢复探测不过必须明确 `NOT confirmed`，不能宣称恢复成功。主门默认 30 次探测、回滚门默认 15 次，可配置；每次 curl 有 2s connect/5s max 超时，所以探测总墙钟时间可能超过该数字秒。
- 回滚以非零退出报警并删除失败新 release；数据库迁移**不自动回滚**，必须输出快照路径或无快照的人工核查提示。仅健康确认后执行 release/backup prune 和 deployed-sha 记录。bootstrap 初始 release 保留正在运行的 `.next`，排除废弃交换目录；迁入 repo 时也排除旧 `.next`。

## 1. 前置准备（获准窗口后、合并前）

| # | 步骤 | 验证命令与预期 |
|---|------|----------------|
| 1.1 | PR 合并前，先把本 PR 的两个迁移脚本与 unit 模板传到服务器临时目录（bootstrap 不依赖脚本位于仓库内）：`scp scripts/bootstrap.sh scripts/rollback.sh deploy/yyh.service root@47.106.100.243:/tmp/hiy-68/` | `ssh root@47.106.100.243 ls -la /tmp/hiy-68/` 列出 3 个文件 |
| 1.2 | 独立冷快照：按下方命令在同一个唯一目录备份应用与旧 systemd unit，记录绝对路径 | 两份资产完整可读；归档可列出，unit 与原文件一致；服务恢复健康 |
| 1.3 | 确认选用的共享环境（优先 `/srv/yyh/.env.production`，否则 `/srv/yyh/.env`）已改绝对路径（否则 bootstrap 拒绝），先设置 `SHARED_ENV` 为该绝对路径再执行 `grep -E '^(DATABASE_URL\|MEDIA_DIR)' "$SHARED_ENV"` | 输出 `DATABASE_URL=file:/srv/yyh/data/yyh.db` 与 `MEDIA_DIR=/srv/yyh/data/media`；缺则先编辑 `.env`，**不要**继续 |
| 1.4 | 确认 rsync 可用：`command -v rsync` | 有路径输出；没有则 `yum install -y rsync` |
| 1.4a | HIY-145 停服前检查（下方冷快照的 `systemctl stop` 之前）：按文首「运行中生产库的操作红线」查已删除的库文件；有输出即停止 | 无输出 |
| 1.5 | 磁盘门槛：`df -h /srv`，结合 §2 演练的单 release 实测体积 S；用 `df -k /srv` 的 Available 与 `du -sk` 同单位比较 | **可用余量低于 2 × S 不得进入窗口**；另需预留 sandbox、全量快照、repo 构建、DB/media/backups 和日志空间，先清理或扩容并复查 |

冷快照（仅在批准窗口内执行；失败时 EXIT trap 也尝试恢复服务，失败快照不可用于恢复）：

```bash
set -Eeuo pipefail
SNAPSHOT_DIR="/srv/yyh-pre-hiy68-step2-$(date +%Y%m%dT%H%M%SZ)"
mkdir "$SNAPSHOT_DIR"
systemctl stop yyh
trap 'systemctl start yyh' EXIT
cp -L --preserve=mode,ownership,timestamps /etc/systemd/system/yyh.service "$SNAPSHOT_DIR/yyh.service"
tar -C /srv -czf "$SNAPSHOT_DIR/yyh.tar.gz" yyh
tar -tzf "$SNAPSHOT_DIR/yyh.tar.gz" >/dev/null
cmp /etc/systemd/system/yyh.service "$SNAPSHOT_DIR/yyh.service"
systemctl start yyh
trap - EXIT
curl -fsS http://127.0.0.1:3000/yyh/api/health
printf 'Record snapshot directory: %s\n' "$SNAPSHOT_DIR"
```

若 `systemctl cat yyh` 存在 drop-in 覆盖，须将对应文件与路径同样独立备份并加入恢复清单；资产清单不完整不得继续。

## 2. 演练（在备份目录上完整跑一遍，不动生产）

| # | 步骤 | 验证命令与预期 |
|---|------|----------------|
| 2.0 | 记录生产基线：`systemctl show yyh -p ActiveState -p SubState -p MainPID -p ActiveEnterTimestampMonotonic > /tmp/hiy68-service-before`；`sha256sum /etc/systemd/system/yyh.service > /tmp/hiy68-unit-before` | 只读记录；沙箱 manifest 必须为 `UNIT_INSTALLED=false`，不保存生产 unit |
| 2.1 | 目录级拷贝：`rsync -aH /srv/yyh/ /srv/yyh-sandbox/` | `ls /srv/yyh-sandbox` 有 `scripts data .env`（`.env` 为隐藏文件，`ls -a` 确认） |
| 2.2 | 空跑：`bash /tmp/hiy-68/bootstrap.sh --target /srv/yyh-sandbox --dry-run` | 全程 `[bootstrap] DRY-RUN:` 前缀，结尾 `Dry run finished; no changes were made.`，**无任何真实改动** |
| 2.3 | 实跑（不装 unit）：`bash /tmp/hiy-68/bootstrap.sh --target /srv/yyh-sandbox` | 结尾打印 Verify 清单；`readlink /srv/yyh-sandbox/current` → `releases/<40位sha>`；`git -C /srv/yyh-sandbox/repo rev-parse HEAD` 输出该 sha；`ls /srv/yyh-sandbox` 只剩 `.env bootstrap-backup current data releases repo` |
| 2.3a | 回滚前测量 release：`du -sk /srv/yyh-sandbox/releases/*`；`du -sh /srv/yyh-sandbox/releases/*` | 工单记录单 release 体积 S、keep=3 的 3 × S 估算及 `df -h /srv`；不把跨 release 硬链共享计入预算 |
| 2.4 | 演练回滚：`bash /tmp/hiy-68/rollback.sh --target /srv/yyh-sandbox --yes --skip-service --health-url ""` | 结尾 `Rollback complete`；`git -C /srv/yyh-sandbox rev-parse HEAD` 在根目录可用；`diff <(tar -tf ...) ` 或抽查 `scripts/deploy.sh` 内容为旧版（grep 不到 `releases/`） |
| 2.4a | 再次记录相同 service 属性到 `/tmp/hiy68-service-after`；`diff -u /tmp/hiy68-service-before /tmp/hiy68-service-after`；`sha256sum -c /tmp/hiy68-unit-before` | 状态、PID、进入 active 时间和 unit 文件哈希不变；脚本无 systemctl 调用和宿主 unit 写入（本地 mock 回归验证）；差异须调查 |
| 2.5 | 演练后清理：`rm -rf /srv/yyh-sandbox` | 目录不存在；生产 `/srv/yyh` 结构未变：`systemctl status yyh` 仍 active |

## 3. 正式窗口（低峰期，预估 10 分钟停机 + 观察）

> 顺序约束：**先 bootstrap，后合并 PR**。合并会触发 CI deploy，新 workflow `cd $DEPLOY_PATH/repo`；若 repo 尚未就位，deploy job 会失败但不影响生产（脚本在服务器本地执行失败，服务保持运行）。

| # | 步骤 | 验证命令与预期 |
|---|------|----------------|
| 3.1 | 合并前再确认生产健康：`curl -fsS http://127.0.0.1:3000/yyh/api/health` | `"status":"ok"`,`"database":"ok"`；不健康则停止窗口，先修生产 |
| 3.2 | 正式 bootstrap（含 unit 安装与重启）。**执行前**按文首「运行中生产库的操作红线」查已删除的库文件；有输出即停止。然后：`bash /tmp/hiy-68/bootstrap.sh --install-unit --unit-file /tmp/hiy-68/yyh.service` | 结尾 `Bootstrap complete`；`ls /srv/yyh` 只剩 `.env bootstrap-backup current data releases repo` |
| 3.3 | unit 生效验证：`systemctl show -p WorkingDirectory -p EnvironmentFiles yyh` | `WorkingDirectory=/srv/yyh/current`；`EnvironmentFiles` 包含 `/srv/yyh/.env` 与 `/srv/yyh/.env.production`（ignore_errors=yes，至少一个存在） |
| 3.4 | 服务健康：`systemctl status yyh --no-pager` + `curl -fsS http://127.0.0.1:3000/yyh/api/health` | active (running)；health JSON `status:ok`、`database:ok`；`journalctl -u yyh -n 50 --no-pager` 无启动报错 |
| 3.5 | 共享状态抽查：`ls -la /srv/yyh/current/data 2>&1`；`ls -la /srv/yyh/data/yyh.db*`（只看文件，**不要**用 `sqlite3` 打开运行中的库，见文首「运行中生产库的操作红线」） | `current/data` 不存在（证明 app 没把数据写进软链内）；db 文件在 `/srv/yyh/data/` 且 mtime 正常 |
| 3.6 | 合并会自动部署并重启服务，**合并前**按文首「运行中生产库的操作红线」查已删除的库文件；有输出即停止。然后合并 PR，观察 Actions deploy job | job 绿；服务器上 `readlink /srv/yyh/current` 变为新 SHA；`/srv/yyh/data/deployed-sha` 内容与新 SHA 一致 |
| 3.7 | 合并后健康观察 10 分钟：`watch -n5 'curl -fsS http://127.0.0.1:3000/yyh/api/health'` | 持续 `status:ok`；`journalctl -u yyh -n 100 --no-pager` 无循环重启（`Restart=on-failure` 触发会在日志留痕） |

## 4. 回滚触发条件与动作

**有效期**：`rollback.sh` 仅适用于首次切换及 24h 观察期，且须先确认 manifest、旧 unit/deploy.sh 和 `releases/$INITIAL_RELEASE` 齐全；24h 不是产物保留保证。超过 `RELEASE_KEEP` 次部署后初始 release 可能被 prune（current/previous 保护不保护初始版），即使在 24h 内也不得假设可用。超期或资产缺失由发布级回滚或独立冷快照接管，数据库迁移兼容性与新增数据须单独核对。

**bootstrap 阶段（3.2–3.5）任一验证不过：**
- 动作：`bash /tmp/hiy-68/rollback.sh --target /srv/yyh --yes`（自动恢复旧 deploy.sh、旧 unit、回迁 repo 与文件树、重启服务并做健康门）。
- 触发条件清单：
  - 3.2 bootstrap 脚本本身报错退出（trap 会打印失败行号）；
  - 3.3 unit 字段与预期不符；
  - 3.4 服务起不来或 health 门 30 秒不过；
  - 3.5 发现 `current/data` 存在或 db 异常。
- 回滚后验证：`readlink /srv/yyh/current` 不存在、`git -C /srv/yyh rev-parse HEAD` 可用、`curl -fsS http://127.0.0.1:3000/yyh/api/health` 恢复 `status:ok`。验证不过则按下方恢复 §1.2 的独立冷快照（会回退快照后的数据，先评估并保全新增数据）。

```bash
set -Eeuo pipefail
# 填写工单的唯一快照目录，禁止用通配符选择归档。
SNAPSHOT_DIR=/srv/yyh-pre-hiy68-step2-YYYYMMDDTHHMMSS
test -s "$SNAPSHOT_DIR/yyh.service"
tar -tzf "$SNAPSHOT_DIR/yyh.tar.gz" >/dev/null
systemctl stop yyh
# 保留故障现场；磁盘预算须覆盖，不能删除唯一恢复线索。
mv /srv/yyh "/srv/yyh-failed-$(date +%Y%m%dT%H%M%S)"
tar -C /srv -xzf "$SNAPSHOT_DIR/yyh.tar.gz"
cp --preserve=mode,ownership,timestamps "$SNAPSHOT_DIR/yyh.service" /etc/systemd/system/yyh.service
# 如有 drop-in，按快照清单还原后继续。
systemctl daemon-reload
systemctl start yyh
systemctl show -p WorkingDirectory -p EnvironmentFiles yyh
curl -fsS http://127.0.0.1:3000/yyh/api/health
```


**整体回滚后的 CI 状态缺口（运维必须处理，防事后遗忘）：**
- 背景：rollback.sh 把服务器还原成 legacy 原地布局后（无 `/srv/yyh/repo`），main 上的 deploy.yml 已是 `cd $DEPLOY_PATH/repo`——下一次 main 触发的 CI 部署必然在 ssh 第一步失败（生产不受影响，服务继续跑旧代码，但 deploy 队列会卡红，后续提交都堵着）。
- 执行 rollback.sh 时必须同时二选一，并在工单/值班记录里写明走哪条：
  1. **尽快重新 bootstrap**：按 §3 窗口重跑 bootstrap（§2 演练产物还在 `/tmp/hiy-68/` 时可直接复用），恢复 `repo` 布局后 CI 自动恢复；或
  2. **在 main 上回退 #27**：revert 合并提交，deploy.yml 回到 `cd $DEPLOY_PATH`，服务器 legacy 布局与 CI 重新一致。
- 只回滚服务器、不处理 main 是不完整回滚：CI 会卡到上述两条之一被执行为止。rollback.sh 结尾会打印同样的提示。

**deploy.sh 阶段（合并后 CI 部署）health 门不过：**
- 首次服务重启失败或健康门失败时无需事先批准：deploy.sh 内置回滚——软链自动回指上一 release 并 restart，再次健康探测并诚实报告恢复状态后以非零退出报警，失败的 release 目录被删除。验证：`readlink /srv/yyh/current` 指向上一 SHA，`curl -fsS http://127.0.0.1:3000/yyh/api/health` 正常。
- 若连上一 release 也起不来（极 unlikely）：`bash /tmp/hiy-68/rollback.sh --target /srv/yyh --yes`，或 1.2 快照兜底。

## 5. 风险与说明

- **磁盘占用与不可变性**：每个 release 是含 `node_modules` 的自包含构建产物，staging 完成后不可原地修改。`deploy.sh` 默认 `RELEASE_KEEP=3`；`deploy.sh` 与 `bootstrap.sh` 使用 `rsync -aH`，只保留同一次传输集合内部已有的硬链关系，没有 `--link-dest`，不同 release（以及 repo）不会自动共享 inode。按单 release 的实占 S 预算，keep=3 常态约 3 × S；prune 在健康门后才执行，构建新 release 时至少会短暂多一份，受保护旧 release 也可能使数量超过 3。§1.5 的 2 × S 可用余量是最低入窗门槛，不能替代快照、sandbox、构建和共享状态的额外预算。
- **本地沙箱测量（2026-12-30）**：macOS 上以测试环境变量完成 `pnpm build`，用 deploy.sh 的实际 `rsync -aH --delete` staging 命令生成 `/tmp/hiy68-pr27-sandbox/releases/review`（含 `.next`、`node_modules`，排除共享状态）；`du -sk` 为 **1,587,976 KiB ≈ 1.514 GiB**，keep=3 约 **4.543 GiB**，额外 2 × S 门槛约 **3.029 GiB**。这是本地构建实占参考，依赖平台与文件系统不同，不能替代 §2.3a 的服务器 sandbox 实测。若此前报告的 `/srv` 余量 3.9 GiB 仍成立，只高于该参考最低门槛约 0.87 GiB，且容不下三份 release 的新增空间；仍须按现存 release/repo 占用、快照、sandbox 与构建峰值重新核算，不能据此直接批准进窗口。本次未读取或修改生产，实时 `df -h /srv` 结论留待窗口前验证。
- **mv -T 依赖 GNU coreutils**：生产为 Linux 无问题；脚本内置探测，非 GNU 环境（如 macOS 本地演练）使用 Python `os.replace` 做单次原子 rename（演练机需有 python3）。
- **CI/workflow 时序**：deploy job 改为 `cd $DEPLOY_PATH/repo`。bootstrap 未完成前合并会导致 deploy job 失败（不影响生产）；务必按 3.2 → 3.6 顺序执行。
- **共享环境**：unit 按 `.env` → `.env.production` 覆盖加载；deploy 与 workflow 选择 `ENV_FILE` → `.env.production` → `.env`。环境文件位于 APP_ROOT 共享根，不进入 current；运维不得在两个文件保留冲突的共享路径配置。
- **releases prune 保护**：当前 release 与回滚来源 release 永不被 prune 删除；`data/backups` 仍按 keep 7 轮转。
- **回滚有效期**：仅首次切换及 24h 观察期且资产齐全时适用；超过 `RELEASE_KEEP` 次部署初始版可能已被 prune，后续由发布级回滚或独立冷快照接管（§4）。
- **回滚后重试**：rollback.sh 保留 `bootstrap-backup/` 供审计；重新尝试第二步前需先清理（脚本会提示）。

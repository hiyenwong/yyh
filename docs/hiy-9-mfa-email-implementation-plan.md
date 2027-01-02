# HIY-9 技术实施方案与字段 / 流程设计文档（后台强制 MFA + 后台邮件设置）

> **文档状态**：设计门禁交付稿（基于工作区 `puffin` 当前真实代码结构与已落地后端实现撰写）
> **分支基准**：`hiyenwong/feat-hiy-9-mfa`（父提交 `e5b52d1`；复工合并前须 rebase 至最新 `origin/main`，当前含 PR #25 `b8691e1` 与 PR #26 `157c0c6`）
> **当前门禁约束**：**暂停**继续编写阶段 A/B `/admin` 前端 UI、**严禁** `git push` / 开 PR / 合并部署；须待项目管理核对需求覆盖度，且设计总监输出 Stitch 正式设计稿后，再恢复 UI 对齐实现、全量测试与 PR 提交。
> **后端编译基线核验**：在未改动任何代码前提下实测 `pnpm typecheck`（`tsc --noEmit`）通过（exit 0）；`pnpm test:unit`（`vitest.unit.config.ts`）25/25 文件通过（137 passed, 2 skipped）。

---

## 1. 拍板口径基线（2026-12-30 总监代拍板）

### 1.1 阶段 A：后台强制 MFA（TOTP 验证器）

| 决策项 | 拍板口径 | 本仓库实现映射 |
| --- | --- | --- |
| 认证因子协议 | **TOTP 验证器 App**（RFC 6238，HMAC-SHA1、6 位数字、30 秒周期），拒绝短信与邮箱一次性验证码 | `src/lib/mfa/totp.ts`（纯 Node `node:crypto` 实现，零第三方 OTP 依赖） |
| 二维码生成 | **服务端本地生成** Data URL，密钥绝不出服务器，不调用任何外链二维码 API | `src/lib/mfa/endpoints.ts` 调用 `qrcode` (`toDataURL`) 本地渲染 |
| 强制覆盖范围 | **登录**与**找回密码**均强制 MFA；**全员首次登录强制绑定**（含既有未绑定账号） | `src/collections/Users.ts` 启用 `disableLocalStrategy: { enableFields: true }` + `mfaSessionStrategy` |
| 找回密码渠道 | **绝不走邮件**；仅允许已绑定 TOTP 的账号通过「邮箱 + TOTP 动态码或一次性恢复码」自助重置密码；未绑定账号禁止自助重置 | `POST /api/users/mfa/password-reset`（`passwordResetEndpoint`） |
| 应急与恢复 | 首次绑定一次性发放 10 组恢复码（加盐哈希落库、单次消费）；管理员可重置他人 MFA；另提供服务端运维应急 CLI | `src/lib/mfa/recovery.ts`、`POST /api/users/mfa/reset`、`scripts/reset-mfa.ts` |
| 二期演进 | **WebAuthn / Passkey** 列为二期可选，不在 HIY-9 首期范围 | `mfaSessionStrategy` 与 `users` 模型预留扩展位 |

### 1.2 阶段 B：后台邮件设置（仅未来通知用途）

| 决策项 | 拍板口径 | 本仓库实现映射 |
| --- | --- | --- |
| 默认发信服务商 | **Resend（SMTP 中继）**，同时支持 `Custom SMTP` 以便后续切换或本地 Mock SMTP 验证 | `src/globals/EmailSettings.ts`、`src/lib/email/settings.ts`（`RESEND_PRESET`）、`src/lib/email/smtp.ts`（`nodemailer`） |
| 发信地址 | 使用现有站点域名 `noreply@<SITE_URL hostname>` | `defaultFromAddress()`（`src/lib/email/settings.ts`） |
| 域名 DNS 要求 | **SPF 必需、DKIM 必需、DMARC 建议；纯发信无需 MX 记录、无需独立 IP** | 前端配置页中英双语提示 + 运维部署核对清单（见第 4.4 节） |
| 用途边界 | **仅服务未来通知类用途，绝不用于找回密码** | `sendNotificationEmail()`（`src/lib/email/smtp.ts`）；`Users` 禁用 Payload 原生邮件重置流程 |
| 权限边界 | **仅管理员（`role === 'admin'`）可读写与测试发信**；`editor` 与匿名请求一律拒绝（403 / 401） | `EmailSettings.access.read = isAdmin`、`requireAdmin()` 端点守卫 |

### 1.3 工作区现有资产盘点（完整保留清单）

#### 已落地的后端代码、迁移与脚本（完整保留）
- **依赖**：`package.json` / `pnpm-lock.yaml`（新增 `qrcode`、`@types/qrcode`、`nodemailer`、`@types/nodemailer`）
- **MFA 核心库**：
  - `src/lib/mfa/crypto.ts`（AES-256-GCM 加解密与密钥派生）
  - `src/lib/mfa/totp.ts`（RFC 4648 Base32、RFC 4226 HOTP、RFC 6238 TOTP、±1 窗口与单调防重放）
  - `src/lib/mfa/recovery.ts`（10 组 `XXXXX-XXXXX` 恢复码生成、加盐哈希与单次消费）
  - `src/lib/mfa/password.ts`（兼容 Payload 本地策略的 PBKDF2-SHA256 哈希与校验）
  - `src/lib/mfa/token.ts`（HMAC-SHA256 自包含短时/会话令牌与 `jti` 单次消费）
  - `src/lib/mfa/rate-limit.ts`（按 `scope:identifier:ip` 限流与锁定）
  - `src/lib/mfa/users.ts`（用户 MFA 生命周期领域操作）
  - `src/lib/mfa/strategy.ts`（`yyh-mfa-session` 唯一认证策略）
  - `src/lib/mfa/endpoints.ts`（8 个 `/api/users/mfa/*` 端点）
- **邮件核心库与全局集合**：
  - `src/globals/EmailSettings.ts`（`emailSettings` Global）
  - `src/lib/email/settings.ts`（Resend 预设、表单校验、加密保存、视图脱敏）
  - `src/lib/email/smtp.ts`（`nodemailer` 传输器与通知发信封装）
  - `src/lib/email/endpoints.ts`（`save` / `test` 管理员端点）
- **配置、集合、迁移与脚本**：
  - `src/collections/Users.ts`、`src/payload.config.ts`、`src/payload-types.ts`
  - `src/migrations/20261230_130803_hiy9_mfa_email.ts`、`src/migrations/20261230_130803_hiy9_mfa_email.json`、`src/migrations/index.ts`
  - `scripts/create-admin.ts`（改用 `createUserWithPassword`）、`scripts/reset-mfa.ts`（运维应急 CLI）、`scripts/smoke-mfa.ts`（后端冒烟脚本）

#### 待 Stitch 正式设计稿对齐的 UI 草稿文件（当前冻结保留，不继续开发）
- `src/components/admin/mfa/MfaLogin.tsx`（草稿，待对齐 Stitch）
- `src/components/admin/mfa/MfaSetup.tsx`（草稿，待对齐 Stitch）
- `src/components/admin/mfa/MfaForgot.tsx`（草稿，待对齐 Stitch）
- `src/components/admin/mfa/mfa.module.css`（草稿，待对齐 Stitch）
- `src/components/admin/email/EmailSettings.tsx`（草稿，待对齐 Stitch）
- `src/components/admin/email/email-settings.module.css`（草稿，待对齐 Stitch）
- `src/components/admin/EmailSettingsLink.tsx`（草稿，待对齐 Stitch）

---

## 2. 数据模型与可回退 SQLite 迁移设计

### 2.1 `users` 集合（SQLite 表：`users`）

文件：`src/collections/Users.ts`，生成类型：`src/payload-types.ts`（`User` / `UsersSelect`）。

#### 字段定义与落库映射

| Payload 字段名 | SQLite 列名 | SQLite 类型 / 默认值 | `hidden` | 字段级 Access（当前实现） | 落库内容与语义 |
| --- | --- | --- | --- | --- | --- |
| `email`（既有） | `email` | `text` | `false` | Payload Auth | 登录邮箱（写库统一 `trim().toLowerCase()`） |
| `hash` / `salt`（既有，由 `enableFields: true` 保留） | `hash` / `salt` | `text` | `true` | Payload Auth | PBKDF2-SHA256 密码哈希（`pbkdf2-sha256-v1:<hex>` 或 `100k` 兼容前缀）与 32B hex 盐值 |
| `role`（既有） | `role` | `text` (`'admin' \| 'editor'`) | `false` | `saveToJWT: true` | 管理员 / 编辑角色 |
| `totpEnabled` | `totp_enabled` | `integer DEFAULT false` | `false` | `read/update/create: () => false`（*建议见下方复核项*） | 是否已完成 TOTP 激活；为 `false` 时 `mfaSessionStrategy` 拒绝一切会话 |
| `totpSecret` | `totp_secret` | `text` | `true` | `read/update/create: () => false` | 已激活 TOTP Base32 密钥的 AES-256-GCM 密文（永不回显） |
| `totpPendingSecret` | `totp_pending_secret` | `text` | `true` | `read/update/create: () => false` | 首次绑定/轮换中尚未验证激活的临时密钥 AES-256-GCM 密文；激活后置 `null` |
| `totpLastStep` | `totp_last_step` | `numeric` | `true` | `read/update/create: () => false` | 上一次成功消费的 30s 绝对时间步 `Math.floor(ms / 30000)`，单调递增防重放 |
| `recoveryCodes` | `recovery_codes` | `text` | `true` | `read/update/create: () => false` | JSON 字符串数组，存 10 条一次性恢复码加盐 SHA-256 哈希；单次使用后立即移除 |
| `sessionEpoch` | `session_epoch` | `numeric` | `true` | `read/update/create: () => false` | 会话版本号（默认按 `0` 解释）；重置密码或重置 MFA 时 `+1`，令所有历史会话立即失效 |
| `mfaEnrolledAt`（*建议补齐项*） | `mfa_enrolled_at` | `text`（ISO-8601） | `false` | `read: isAdmin, create/update: () => false` | 记录用户最近一次完成 TOTP 激活的时间，供管理后台审计；重置 MFA 时置 `null` |

> **命名与访问控制复核项（编码复工前确认）**：
> 1. **命名对齐**：`puffin` 已有后端采用 `totpLastStep`（对应 SQLite `totp_last_step`）；建议保持 `totpLastStep` 为最终字段名，避免不必要的重命名成本。
> 2. **`mfaEnrolledAt` 补齐**：当前 `20261230_130803_hiy9_mfa_email.ts` 尚未包含 `mfa_enrolled_at` 列；在合并/发版前（未入生产前）直接补入同一迁移文件即可，零历史包袱。
> 3. **`totpEnabled` 管理员只读可见性**：当前 `src/collections/Users.ts` 将 `totpEnabled` 也挂在 `secretFieldAccess` 下（`read: () => false`），导致管理员在后台 Users 列表/详情页也看不到目标账号是否已绑定 TOTP。建议将其 `access` 调整为 `{ read: isAdmin, create: () => false, update: () => false }`，仅允许管理员只读查看绑定状态；其余 5 个密钥/哈希/状态字段严格保持 `hidden: true` + `read/create/update: () => false`。
> 4. **禁用本地策略后的后台创建/改密路径**：启用 `disableLocalStrategy: { enableFields: true }` 后，Payload 不会自动拦截 `password` 字段做哈希。除 `scripts/create-admin.ts` 已改用 `createUserWithPassword()` 外，还须为后台管理员“新建 editor”提供受控入口（例如在 `Users` 的 `beforeChange` hook 中对管理员提交的临时密码字段调用 `hashPassword()` 写入 `hash`/`salt` 并清除明文），避免后台 UI 新建用户无密码可登。

### 2.2 `emailSettings` 全局配置（SQLite 表：`email_settings`）

文件：`src/globals/EmailSettings.ts`，生成类型：`src/payload-types.ts`（`EmailSetting` / `EmailSettingsSelect`）。

| Payload 字段名 | SQLite 列名 | SQLite 类型 / 默认值 | `hidden` | 字段级 Access | 说明与预设 |
| --- | --- | --- | --- | --- | --- |
| `enabled` | `enabled` | `integer DEFAULT false` | `false` | 读：`isAdmin`；写：走 `/save` | 是否启用通知邮件发送总开关 |
| `provider` | `provider` | `text DEFAULT 'resend'` | `false` | 同上 | 服务商枚举：`resend`（Resend SMTP）\| `custom`（自定义 SMTP） |
| `host` | `host` | `text` | `false` | 同上 | SMTP 主机；`resend` 预设自动补全 `smtp.resend.com` |
| `port` | `port` | `numeric` | `false` | 同上 | SMTP 端口（`1..65535`）；`resend` 预设 `465` |
| `security` | `security` | `text DEFAULT 'tls'` | `false` | 同上 | 传输安全：`tls`（465）\| `starttls`（587）\| `none`（仅本地/测试中继）；`resend` 预设 `tls` |
| `username` | `username` | `text` | `false` | 同上 | SMTP 用户名；`resend` 预设 `resend` |
| `passwordEncrypted` | `password_encrypted` | `text` | `true` | `read/update/create: () => false` | SMTP 密码 / Resend API Key 的 AES-256-GCM 密文，任何 API 永不回显 |
| `passwordConfigured` | `password_configured` | `integer DEFAULT false` | `false` | `update/create: () => false` | 布尔状态位，前端据此展示“已保存凭据 / 留空保留”而不触碰密文 |
| `fromAddress` | `from_address` | `text` | `false` | 读：`isAdmin`；写：走 `/save` | 发件人邮箱，默认 `noreply@<SITE_URL hostname>` |
| `fromName` | `from_name` | `text` | `false` | 同上 | 发件人显示名（可选，发信时格式化为 `"Name" <addr>`） |
| `updatedAt` / `createdAt` | `updated_at` / `created_at` | `text` | Payload 自动 | Payload 自动 | 审计时间戳 |

全局级 Access：`admin: { hidden: true }`（不直接暴露 Payload 通用编辑表单，走专属自定义页面 `/admin/email-settings`），`access: { read: isAdmin, update: () => false, readVersions: () => false }`。所有写入必须经 `POST /api/globals/emailSettings/save` 校验并加密后通过 `overrideAccess: true` 写入。

### 2.3 加密算法、恢复码哈希与密钥派生策略

| 安全对象 | 算法与存储格式 | 密钥 / Pepper 来源 | 实现文件 |
| --- | --- | --- | --- |
| `totpSecret` / `totpPendingSecret` / `passwordEncrypted` | **AES-256-GCM**，随机 12B IV + 16B AuthTag；编码为 4 段 `v1.<base64url(iv)>.<base64url(tag)>.<base64url(ciphertext)>` | `MFA_SECRET_KEY?.trim() \|\| PAYLOAD_SECRET` → `scryptSync(source, 'yyh-mfa-aes256gcm-v1', 32)` | `src/lib/mfa/crypto.ts` |
| `recoveryCodes` | 10 组 10 字符（`XXXXX-XXXXX`，32 字符无歧义集 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`）；归一化（大写去连字符）后存储 `<salt>:<sha256(salt:pepper:normalized)>` | 同源 `MFA_SECRET_KEY?.trim() \|\| PAYLOAD_SECRET` 作为 server-side pepper + 每码随机 salt | `src/lib/mfa/recovery.ts` |
| `mfa-challenge` / `mfa-enroll` / `session` 令牌 | **HMAC-SHA256** 自包含签名令牌 `<base64url(claims)>.<base64url(hmac)>`，`claims = { p, u, e?, iat, exp, jti }`；校验使用 `timingSafeEqual` | 同源 `MFA_SECRET_KEY?.trim() \|\| PAYLOAD_SECRET` | `src/lib/mfa/token.ts` |
| 用户密码 `hash` / `salt` | **PBKDF2-SHA256**（600,000 迭代，32B key，前缀 `pbkdf2-sha256-v1:`），向下兼容 100k / 25k 既有 Payload 哈希格式；校验使用 `timingSafeEqual` | 32B 随机 hex salt | `src/lib/mfa/password.ts` |

**环境变量与运维策略**：
- `PAYLOAD_SECRET`（≥32 字符，已在 `src/payload.config.ts` 启动时强制校验）作为默认密钥派生源，确保现有环境无需新增环境变量即可启动。
- 预留可选独立密钥 `MFA_SECRET_KEY`（建议写入 `.env.example` 与 `scripts/deploy.sh` 注释），支持未来与 `PAYLOAD_SECRET` 隔离轮换。
- **密钥轮换警告**：若修改生产环境 `MFA_SECRET_KEY`（或在未设 `MFA_SECRET_KEY` 时轮换 `PAYLOAD_SECRET`），已落库的 `totp_secret` 与 `password_encrypted` 将无法解密、所有在线会话立即失效；更换密钥前须通过离线迁移脚本重加密或计划全员重绑。
- **复工前安全加固项（代码审查发现）**：
  1. `src/lib/mfa/recovery.ts`：`verifyRecoveryCode()` 须改用 `timingSafeEqual` 比较摘要；`hashRecoveryCode()` 的每码 salt 建议由 `randomInt(0x7fffffff)`（31-bit）升级为 `randomBytes(16).toString('hex')`（128-bit）；`recoveryPepper()` 缺失 env secret 时应直接抛错，不再回退硬编码字符串 `'yyh-recovery-codes'`。
  2. `src/lib/mfa/crypto.ts`：顶部注释原写 5 段格式，实装为 4 段 `v1.<iv>.<tag>.<ciphertext>`，复工时同步更正注释。

### 2.4 可回退 SQLite 迁移（`up` / `down`）与回滚安全策略

文件：`src/migrations/20261230_130803_hiy9_mfa_email.ts`（及配套快照 `.json`，已注册于 `src/migrations/index.ts`）。

- **`up()`**：
  1. `CREATE TABLE \`email_settings\``（13 列，含 `id`, `enabled`, `provider`, `host`, `port`, `security`, `username`, `password_encrypted`, `password_configured`, `from_address`, `from_name`, `updated_at`, `created_at`）。
  2. 对 `users` 表依次执行 `ALTER TABLE \`users\` ADD` 新增 `totp_enabled`、`totp_secret`、`totp_pending_secret`、`totp_last_step`、`recovery_codes`、`session_epoch`（如确认补齐 `mfaEnrolledAt`，在入主干前合并追加 `mfa_enrolled_at text`）。
- **`down()`**：
  1. `DROP TABLE \`email_settings\``。
  2. 对 `users` 表依次执行 `ALTER TABLE \`users\` DROP COLUMN` 删除上述 6（或 7）列。

**回滚安全策略**：
1. **SQLite `DROP COLUMN` 约束检查**：上述新增列均无索引、无外键、无 `UNIQUE`/`CHECK` 约束，满足 SQLite 3.35+ / libSQL 原生 `ALTER TABLE DROP COLUMN` 要求，且在 WAL 模式下可正常执行。
2. **数据不可逆提示**：执行 `down()` 会**永久清除**已绑定的 TOTP 密钥、恢复码与 SMTP 凭据；生产回滚前必须已存在 `scripts/deploy.sh` 自动生成的预部署备份快照（`scripts/archive-backup.ts`），或先手工备份 SQLite DB（含 `-wal` / `-shm` 完整热备）。
3. **代码与 Schema 原子配套回滚**：禁止在应用仍运行 HIY-9 代码（`disableLocalStrategy: { enableFields: true }`）时单独执行 `migrate:down`，否则会因 `users` 缺少 `totp_enabled` 列导致全部后台接口报错；回滚顺序为「停止服务 → 回退代码版本至 HIY-9 之前 → 执行 `migrate:down` 或恢复预部署 DB 快照 → 启动服务 → 健康检查」。
4. **存量账号平滑过渡**：`up()` 执行后，存量 `admin` / `editor` 账号的 `totp_enabled` 默认为 `0 (false)`、`hash`/`salt` 原样保留，首次用原密码登录即自动进入强制绑定流程，无需重建账号。

---

## 3. 服务端硬拦截、API 契约与安全机制

### 3.1 服务端硬拦截架构（不依赖前端跳转）

```mermaid
flowchart TD
    A["客户端提交邮箱+密码<br/>POST /api/users/mfa/login"] --> B{"限流 & 密码校验"}
    B -- "超限" --> E429["429 RATE_LIMITED"]
    B -- "失败" --> E401["401 INVALID_CREDENTIALS"]
    B -- "通过" --> C{"user.totpEnabled?"}
    C -- "false (首次登录/已重置)" --> D["返回 enrollmentToken<br/>(p='mfa-enroll', TTL 10m)<br/>不签发 Session Cookie"]
    C -- "true (已绑定)" --> E["返回 challenge<br/>(p='mfa-challenge', TTL 5m)<br/>不签发 Session Cookie"]
    D --> F["GET /api/users/mfa/enroll-begin<br/>(Authorization: MFA token)<br/>返回本地 QR DataURL + Base32 密钥"]
    F --> G["POST /api/users/mfa/enroll-verify<br/>校验 6 位 TOTP → 激活并写入 totpLastStep<br/>一次性返回 10 个恢复码 + Set-Cookie"]
    E --> H["POST /api/users/mfa/verify<br/>校验 TOTP(±1步+单调) 或一次性恢复码<br/>通过后 Set-Cookie (p='session')"]
    G --> I["完整后台会话<br/>payload-token (HttpOnly, SameSite=Lax)"]
    H --> I
    I --> J["mfaSessionStrategy 每次请求校验<br/>1. 验签 & p==='session' & 未过期<br/>2. 回查 DB: totpEnabled===true<br/>3. 回查 DB: sessionEpoch===claims.e"]
```

**硬拦截保障点**：
1. **关闭默认认证**：`Users.auth.disableLocalStrategy = { enableFields: true }` 禁用 Payload 默认 `/api/users/login`、`/api/users/forgot-password`、`/api/users/reset-password` 及内置 JWT 策略，杜绝通过旧接口绕过 MFA。
2. **令牌用途严格隔离（`purpose`）**：`mfaSessionStrategy`（`src/lib/mfa/strategy.ts`）只认 `p === 'session'` 令牌。即便攻击者把 `mfa-challenge` 或 `mfa-enroll` 塞进 Cookie 或 `Authorization: JWT ...` 请求任意集合/全局 API，`verifyMfaToken(rawToken, 'session')` 均直接返回 `null`。
3. **实时数据库状态回查**：每次认证请求均按 `claims.u` 回查 `users`：
   - 若 `user.totpEnabled` 为 `false`（未绑定或已被管理员/CLI 重置），返回 `{ user: null }`；
   - 若 `sessionEpochOf(user) !== (claims.e ?? 0)`（密码已重置或 MFA 已重置），旧 Cookie 立即失效。
4. **未通过 MFA 零业务数据暴露**：后台所有受保护集合/全局均依赖 `isAuthenticated` / `isAdmin`，因此未完成绑定或未完成二次校验的请求在任意 `/api/*` 及 `/admin` SSR 数据加载层都被服务端硬拦截。

### 3.2 完整 API 端点与错误码规范

> 注：若站点配置 `BASE_PATH`（如 `/yyh`），所有路径自动挂载于 `${basePath}/api/...` 下。

| 端点 | Method | 鉴权方式 | 请求体 / 参数 | 成功响应（200） | 错误码与状态码 |
| --- | --- | --- | --- | --- | --- |
| `/api/users/mfa/login` | `POST` | 匿名 | `{ email, password }` | 已绑定：`{ mfaRequired: true, challenge }`；未绑定：`{ mfaRequired: false, enrollmentToken }`（**无 Set-Cookie**） | `401 INVALID_CREDENTIALS`、`429 RATE_LIMITED` (`retryAfterSeconds`) |
| `/api/users/mfa/verify` | `POST` | 匿名（携带一次性 `challenge`） | `{ challenge, code }`（6 位 TOTP 或恢复码） | `{ ok: true }` + `Set-Cookie: payload-token=<session>` | `401 INVALID_CHALLENGE`、`401 INVALID_CODE`、`429 RATE_LIMITED` |
| `/api/users/mfa/enroll-begin` | `GET` | 仅 `Authorization: MFA <enrollmentToken>`（不接受会话 Cookie，HIY-137） | 无 | `{ secret, otpauthUri, qrDataUrl }`（`qrDataUrl` 为服务端本地生成 220px PNG Data URL） | `401 UNAUTHENTICATED`、`429 RATE_LIMITED` |
| `/api/users/mfa/enroll-verify` | `POST` | 仅 `Authorization: MFA <enrollmentToken>`（不接受会话 Cookie，HIY-137） | `{ code }`（6 位 TOTP） | `{ ok: true, recoveryCodes: string[10] }` + `Set-Cookie: payload-token=<session>` | `401 UNAUTHENTICATED`、`400 INVALID_CODE`（仅验证码错，计入锁定）、`409 NO_PENDING_ENROLLMENT`、`429 RATE_LIMITED`、`500 ENROLL_FAILED`（其他故障，记服务端日志；后两类不计入锁定） |
| `/api/users/mfa/status` | `GET` | 完整会话 Cookie / JWT | 无 | `{ totpEnabled: boolean, recoveryCodesRemaining: number \| null }` | `401 UNAUTHENTICATED` |
| `/api/users/mfa/logout` | `POST` | 任意 | 无 | `{ ok: true }` + 清除 `payload-token` Cookie | — |
| `/api/users/mfa/reset` | `POST` | 完整会话且 `role === 'admin'` | `{ email }` | `{ ok: true }`（清空目标用户 MFA 凭据 + `sessionEpoch + 1`） | `403 FORBIDDEN`、`404 USER_NOT_FOUND` |
| `/api/users/mfa/password-reset` | `POST` | 匿名（强 MFA 因子） | `{ email, code, password }`（`password.length >= 12`） | `{ ok: true }` + 清除 Cookie（`sessionEpoch + 1` 踢掉全部旧会话） | `400 RESET_FAILED`（统一错误码防枚举）、`429 RATE_LIMITED` |
| `/api/globals/emailSettings` | `GET` | 完整会话且 `role === 'admin'` | 无 | `EmailSettings` 视图（不含 `passwordEncrypted`，含 `passwordConfigured`） | `401` / `403`（Payload Access 拦截） |
| `/api/globals/emailSettings/save` | `POST` | 完整会话且 `role === 'admin'` | `{ enabled, provider, host, port, security, username, password, fromAddress, fromName }` | `{ ok: true, settings: EmailSettingsView }`（`password` 为 `null`/空串则保留既有密文） | `401 UNAUTHENTICATED`、`403 FORBIDDEN`、`400 HOST_REQUIRED \| PORT_INVALID \| FROM_ADDRESS_INVALID \| PASSWORD_REQUIRED` |
| `/api/globals/emailSettings/test` | `POST` | 完整会话且 `role === 'admin'` | `{ to?: string }`（*见 3.4 节第 5 项复核修正，默认当前登录管理员邮箱*） | `{ ok: true }` | `401 UNAUTHENTICATED`、`403 FORBIDDEN`、`400 EMAIL_DISABLED \| EMAIL_NOT_CONFIGURED \| TO_ADDRESS_INVALID`、`429 RATE_LIMITED`、`502 SEND_FAILED`（脱敏 `detail`） |

### 3.3 防重放、限流、防枚举与运维应急

1. **±1 时间步漂移 + 单调防重放**：
   - `verifyTotpWindow()` 按 `current - 1`、`current`、`current + 1`（跨度 90s）使用 `timingSafeEqual` 校验 6 位码，并返回命中的绝对 `step`。
   - `isStepAllowed(step, user.totpLastStep)` 要求 `step > totpLastStep`；激活（`verifyTotpEnrollment`）与日常核验（`verifyUserTotp`）成功后立即更新 `totp_last_step = step`，同一时间步的动态码无法在 30 秒内二次使用，亦不可回退到更早时间步。
2. **失败限流与锁定策略**（`src/lib/mfa/rate-limit.ts`）：
   - `loginLimiter`：连续失败 5 次锁定 900 秒（15 分钟），对齐原 `auth.maxLoginAttempts / lockTime` 语义。
   - `codeLimiter`：连续失败 5 次锁定 300 秒（5 分钟），覆盖 `verify`、`enroll-begin`、`enroll-verify`。
   - `resetPasswordLimiter`：连续失败 5 次锁定 900 秒（15 分钟）。
   - `testLimiter`：邮件测试发信连续失败 5 次锁定 60 秒。
3. **找回密码防账号枚举与会话全量失效**：
   - `passwordResetEndpoint` 对“邮箱不存在 / 账号未绑定 TOTP / TOTP 或恢复码错误 / 密码少于 12 位”统一返回 `400 { error: "RESET_FAILED" }`，不暴露账号是否存在或绑定状态。
   - 重置成功后调用 `setUserPassword()`，写新 `hash`/`salt` 同时将 `sessionEpoch` 加 1，并清除当前 Cookie；所有设备上的历史会话在下次 API/SSR 访问时立即被 `mfaSessionStrategy` 拒绝。
4. **管理员重置与运维应急 CLI**：
   - 在线重置：仅 `admin` 可调用 `POST /api/users/mfa/reset` 重置指定邮箱的 MFA（清空密文、恢复码、步数并递增 `sessionEpoch`），目标账号下次登录自动触发强制重新绑定。
   - 运维应急 CLI（唯一管理员更换手机、或全部管理员丢失验证器时使用，步骤见 README「Replacing an authenticator」）：`pnpm payload run scripts/reset-mfa.ts <email>`，须带外身份核验（语音/第二管理员确认）后在生产维护 Shell 中执行，立即失效该账号会话并要求重新绑定。
   - 更换手机没有自助换绑接口：已绑定账号一律由管理员重置后重新绑定（HIY-137）。

### 3.4 后端既有实现审校清单（编码复工须优先修补的 6 项技术细节）

在完整保留 `puffin` 已有后端代码的基础上，本次逐文件审校识别出以下 6 项必须在解冻编码后优先补齐/修正的问题，已纳入实施清单避免踩坑：

| # | 位置 | 现状问题 | 修复方案 |
| --- | --- | --- | --- |
| 1 | `src/lib/mfa/endpoints.ts`<br>`src/lib/email/endpoints.ts` | `readBody(req)` 仅读取 `req.data`；在 Payload 3.94 自定义 REST 端点中，JSON 请求体未必预填充到 `req.data`（参考 `src/lib/payload/bulk-unpublish.ts` 使用 `req.json()`） | 统一封装 `readJsonBody(req)`：优先 `req.data`，为空且为 JSON 时调用 `await req.json().catch(() => ({}))` |
| 2 | `src/lib/mfa/strategy.ts`（及已删 `src/lib/payload/same-origin-cookie.ts`） | 原 `same-origin-cookie.ts`（提交 `69c2934`）解决反向代理或 RSC 请求剥离 Fetch Metadata 后 `extractJWT` 返回空的问题；现已删除该文件，需防生产 IP/代理下 `/admin` SSR 重定向循环 | 在 `mfaSessionStrategy` 内补入同源安全 `GET`/`HEAD` Cookie 提取兜底（复用完全一致的 `verifyMfaToken(token, 'session')` + `totpEnabled` + `sessionEpoch` 校验，绝不回退旧 JWT），并恢复对应单测 |
| 3 | `src/lib/mfa/endpoints.ts` (`verifyEndpoint`) | 校验验证码**之前**调用 `consumeMfaToken(challenge, 'mfa-challenge')`，用户一旦输错一次 6 位码，challenge 立即作废被迫重输邮箱密码 | 先 `verifyMfaToken` 验证令牌有效，待 TOTP/恢复码验证成功后才将 `claims.jti` 记入已消费集合（失败仅扣减限流次数并返回 `INVALID_CODE`） |
| 4 | `src/lib/email/endpoints.ts` (`testEmailSettingsEndpoint`) | 测试邮件默认发往 `doc.fromAddress`（即 `noreply@站点域名`）；而按拍板口径**纯发信域名无需 MX 记录**，`noreply@` 通常无收件箱，会导致测试发信必然退信或不可查收 | 允许请求体传入 `{ to }`（严格邮箱格式校验），缺省回退为**当前登录管理员邮箱 `req.user.email`**，绝不默认发给 `noreply@` |
| 5 | `src/lib/mfa/rate-limit.ts` (`clientIp`) | 无条件信任 `x-forwarded-for` 首个 IP，攻击者可伪造请求头绕过限流 | 对齐 `src/proxy.ts`：仅当 `process.env.TRUST_REVERSE_PROXY === 'true'` 时读取可信代理 IP，否则回退 `'direct'`；并增加不依赖 IP 的按账号维度限流键防止分布式撞库 |
| 6 | `src/components/admin/email/EmailSettings.tsx`<br>`src/components/admin/EmailSettingsLink.tsx` | 草稿中请求 `/api/globals/email-settings`，与 `EmailSettings` Global 真实 `slug: 'emailSettings'` 不符；且多处硬编码 `/admin/...` 和 `/api/...` 未拼接 `SITE_BASE_PATH`（`/yyh` 子路径部署会 404） | 统一改为 `${basePath}/api/globals/emailSettings`（`/save`、`/test`）与 `${basePath}/admin/...`，并通过统一路由辅助函数拼接 `process.env.SITE_BASE_PATH ?? ''` |

### 3.5 无测试后门策略

- **严格禁令**：生产与测试代码中**严禁**出现 `DISABLE_MFA`、`BYPASS_MFA`、测试万能码或按 `APP_ENV === 'test'` 跳过 MFA 校验的逻辑。
- **确定性真实 TOTP 测试登录方案**：
  - 全仓受影响的测试共 **44 个文件**：
    - 14 个集成测试（`tests/integration/cms/*.test.ts` 调用 `cms.login`）
    - 21 个 E2E 测试/夹具（`tests/e2e/admin/*.spec.ts` 及 `archive-fixtures.ts` 调用 `/api/users/login`）
    - 9 个 E2E 浏览器登录用例（`tests/e2e/admin/*.spec.ts` 直接访问 `/admin/login`）
  - 新增统一测试辅助模块（如 `tests/setup/mfa-test-auth.ts`）：
    1. 预置账号通过 `createUserWithPassword()` 创建，随后调用真实 `beginTotpEnrollment()` + `totp(secret)` + `verifyTotpEnrollment()` 完成真实绑定，并将测试用 Base32 密钥仅保存在测试进程内存/临时测试夹具中（通过 `totp(secret)` 实时计算当前步真实 6 位动态码）。
    2. API 登录测试与 Playwright 登录测试一律走真实 `/api/users/mfa/login` → `/api/users/mfa/verify` 或 `/admin/login` 两步界面输入真实 TOTP 码。
    3. 另单独保留“未绑定新账号首次登录被强制导向绑定”的专项测试，验证无后门硬拦截生效。

---

## 4. 待总监出 Stitch 正式稿的 `/admin` 页面与交互状态清单

> **范围说明**：以下 5 个界面/入口须待设计总监产出 Stitch 正式设计稿后再按稿实现视觉与布局；现有 `src/components/admin/mfa/*`、`src/components/admin/email/*`、`src/components/admin/EmailSettingsLink.tsx` 仅作功能草稿暂存。
> **通用约束**：全部页面须支持 `SITE_BASE_PATH`（根路径 `/` 与 `/yyh` 子路径）、Payload 右上角/登录前 `AdminLanguage` 中英切换（`useTranslation()` + `src/i18n/admin.ts`）、320px 移动端至 1440px 桌面端响应式布局，以及 WCAG / axe-core 可访问性要求（表单 `<label>` 绑定、错误 `role="alert"`、成功提示 `role="status"`、键盘可达与焦点管理）。

### 4.1 首次登录强制绑定页（`/admin/mfa-setup`，`views.mfaSetup`）

- **进入路径**：账号密码校验通过且 `mfaRequired === false` 时，前端将短时 `enrollmentToken` 存于 `sessionStorage` 并导航至 `${basePath}/admin/mfa-setup`；页面挂载即携带 `Authorization: MFA <enrollmentToken>` 调用 `GET /api/users/mfa/enroll-begin`。
- **交互状态清单**：
  1. `loading`（加载态）：准备二维码与密钥期间显示加载提示，禁止重复提交。
  2. `enroll`（扫码与激活态）：
     - 展示服务端本地生成的二维码（`qrDataUrl`，220×220 PNG，带明确“密钥不出服务器”说明）
     - 展示可手动输入的 Base32 密钥明文 + **一键复制按钮**（复制成功态反馈；草稿中仅有文案常量尚未接按钮，正式稿须补全）
     - 6 位数字验证码输入框（`inputMode="numeric"`、`autoComplete="one-time-code"`、支持粘贴/自动去空格）+「激活 / Activate」主按钮
     - 校验失败态（`400 INVALID_CODE`）：内联错误提示引导核对手机设备时钟
     - 限流锁定态（`429 RATE_LIMITED`）：显示剩余秒数 `retryAfterSeconds` 并禁用提交
  3. `codes`（一次性恢复码展示态）：
     - 双列等宽展示 10 组 `XXXXX-XXXXX` 恢复码
     - 提供「复制全部 / Copy all」与「下载 `.txt` / Download」操作（Stitch 稿明确视觉层级）
     - 强警示文案：恢复码**仅展示一次**，刷新或离开后不可再次查看
     - 勾选“我已妥善保存恢复码”确认项（建议）+「进入后台 / Enter admin panel」主按钮
  4. `expired / error`（绑定会话失效态）：`sessionStorage` 无令牌或接口返回 `401 UNAUTHENTICATED`，展示明确说明与「返回登录 / Back to login」链接。

### 4.2 登录与二次验证页（`/admin/login`，`views.login`）

- **进入路径**：覆盖 Payload 默认登录视图，保留 `beforeLogin` 中的 `AdminLanguage` 语言切换器。
- **交互状态清单**：
  1. `credentials`（第一阶段：邮箱 + 密码）：
     - 邮箱输入框（`type="email"`、`autoComplete="username"`）、密码输入框（`type="password"`、`autoComplete="current-password"`）
     - 提交中禁用态（防连点）
     - 错误态：`401 INVALID_CREDENTIALS`（统一提示不泄露账号是否存在）、`429 RATE_LIMITED`（含冷却提示）
     - 底部入口：「忘记密码？使用 TOTP 或恢复码重置」→ `${basePath}/admin/forgot`
  2. `challenge`（第二阶段：二次验证）：
     - 支持 **TOTP 6 位动态码** 与 **一次性恢复码（`XXXXX-XXXXX`）** 两种模式切换（或显式切换标签，分别调整 `inputMode` 为 `numeric` / `text` 与占位示例）
     - 显示当前登录账号脱敏/确认提示 + 「返回重输密码」操作
     - 错误态：`401 INVALID_CODE`（保留当前 challenge 供限流预算内重试）、`401 INVALID_CHALLENGE`（5 分钟挑战过期，提示并引导一键返回第一阶段）、`429 RATE_LIMITED`（锁定提示）
     - 验证成功：服务端下发 `HttpOnly` 会话 Cookie，跳转 `${basePath}/admin`（或安全同源 `redirect` 参数）
  3. `enrollment_redirect`（未绑定引导态）：
     - 第一阶段返回 `mfaRequired: false` 时，明确告知“此账号须先绑定 TOTP 验证器方可进入后台”，提供主按钮进入 `${basePath}/admin/mfa-setup`（或短提示后自动跳转）。

### 4.3 TOTP 找回密码页（`/admin/forgot`，`views.forgot`）

- **进入路径**：覆盖 Payload 默认忘记密码视图（彻底替代邮件找回入口）。
- **交互状态清单**：
  1. `form`（重置表单态）：
     - 显著声明卡片：密码重置仅通过 TOTP 动态码或恢复码完成，**绝不发送重置邮件**；**未绑定 TOTP 的账号禁止自助重置，请联系管理员**
     - 输入项：邮箱、6 位 TOTP 动态码或一次性恢复码、新密码（≥12 字符强度提示）、确认新密码
     - 前端即时校验：密码长度不足 12 位、两次输入不一致（聚焦错误域）
     - 错误态：`400 RESET_FAILED`（严格统一模糊错误文案，不暴露账号存在性或是否绑定 TOTP）、`429 RATE_LIMITED`
  2. `success`（重置完成态）：
     - 明确提示“密码已更新，所有设备上的旧会话已立即失效，请使用新密码与验证器重新登录”
     - 主按钮跳转 `${basePath}/admin/login`

### 4.4 管理员专属邮件配置页（`/admin/email-settings`，`views.emailSettings`）与仪表盘入口

- **入口**：仪表盘 `afterDashboard` 挂载 `EmailSettingsLink`（仅 `admin` 可见，非管理员静默隐藏）。
- **交互状态清单**：
  1. `loading` / `unauthenticated`（401 引导登录）/ `forbidden`（`editor` 直接访问 URL 时呈现明确 403 无权访问页，不渲染表单）。
  2. `ready`（管理员配置表单态）：
     - **用途红线横幅**：明确写清“仅用于未来通知类邮件，绝不用于找回密码”。
     - **DNS 检查清单卡片**（直接内置于页面）：
       - **必需**：SPF 记录、DKIM 记录（按 Resend 控制台域名验证指引配置）
       - **建议**：DMARC 记录
       - **无需**：纯发信场景**无需配置 MX 记录**，**无需独立 IP**
     - **总开关**：`enabled`（启用邮件发送）
     - **服务商预设下拉**：`Resend` / `Custom SMTP`（选择 `Resend` 自动填充 `host=smtp.resend.com`、`port=465`、`security=tls`、`username=resend`，仍允许查看；切 `Custom SMTP` 开放全部连接字段自由编辑）
     - **凭据掩码与保留机制**：`password` 输入框为 `type="password"`（`autoComplete="new-password"`），永不回显旧值；下方显示状态徽标「已配置凭据（留空则保持不变）」或「尚未配置凭据」
     - **发件人配置**：`fromAddress`（默认 `noreply@<站点域名>`）、`fromName`
     - **保存动作与校验反馈**：字段级映射 `HOST_REQUIRED`、`PORT_INVALID`、`FROM_ADDRESS_INVALID`、`PASSWORD_REQUIRED`；保存成功提示并清空密码输入框
     - **测试发信区**：可填测试收件箱（默认当前登录管理员邮箱，不发往无 MX 的 `noreply@`）+「发送测试邮件 / Send test email」按钮；展示发送中态、成功回执态、失败诊断态（展示脱敏后的 SMTP 错误如超时/认证失败/主机不可达）及限流提示（`429 RATE_LIMITED`）

### 4.5 管理员重置他人 MFA 操作入口（Users 详情/列表页补充项）

- 在 `Users` 集合管理界面（仅 `admin` 可见）呈现目标用户 `totpEnabled`（及建议补齐的 `mfaEnrolledAt`）只读状态，并提供「重置 MFA / Reset MFA」危险操作按钮：
  - 二次确认弹窗：提示将清空对方验证器与恢复码、立即踢出对方所有会话，并要求对方下次登录重新绑定
  - 交互态：确认中、重置成功反馈、404/网络失败反馈；调用 `POST /api/users/mfa/reset`

### 4.6 中英双语文案要点（对齐 `src/i18n/admin.ts`）

所有后台集合/字段标签与选项均通过 `src/i18n/admin.ts` 的 `adminLabel(en, zh)` / `adminOption(value, en, zh)` 注册；自定义 React 视图统一通过 `useTranslation()` 判定 `i18n.language === 'zh'` 并调用 `adminMessage(i18n.language, en, zh)`（或结构化双语词典）：

| 错误码 / 关键提示 | English (`en`) | 简体中文 (`zh`) |
| --- | --- | --- |
| `INVALID_CREDENTIALS` | Invalid email or password. | 邮箱或密码错误。 |
| `INVALID_CODE` | Invalid verification code. Check your authenticator clock or recovery code and try again. | 验证码无效，请核对验证器时间或恢复码后重试。 |
| `NO_PENDING_ENROLLMENT` | Setup key no longer valid. Generate a new QR code and replace the entry in your authenticator app. | 绑定密钥已失效，请重新生成二维码并替换验证器中的旧条目。 |
| `ENROLL_FAILED` | Setup could not be completed. This attempt was not counted. | 暂时无法完成绑定，本次不计入尝试次数。 |
| `INVALID_CHALLENGE` | Your sign-in challenge expired. Please sign in again. | 登录验证已过期，请重新输入邮箱和密码。 |
| `RATE_LIMITED` | Too many attempts. Please try again in {N} seconds. | 尝试次数过多，请在 {N} 秒后重试。 |
| `RESET_FAILED` | Password reset could not be completed. Check your details and try again, or contact an administrator. | 无法完成密码重置，请检查信息后重试，或联系管理员。 |
| 未绑定禁自助重置提示 | Accounts without TOTP cannot self-reset. Contact an administrator. | 未绑定 TOTP 的账号无法自助重置，请联系管理员。 |
| 恢复码一次性提示 | Save these one-time recovery codes now. Each works once and they will not be shown again. | 请立即保存这些一次性恢复码：每条仅能使用一次，离开后不再显示。 |
| 邮件用途边界声明 | SMTP relay for future notification emails only. Password recovery never uses email. | SMTP 中继仅用于未来通知类邮件，找回密码绝不使用邮件。 |
| DNS 指引文案 | Sending domain DNS: SPF and DKIM required; DMARC recommended. Outbound-only sending needs no MX record and no dedicated IP. | 发信域名 DNS 要求：SPF 与 DKIM 必需，DMARC 建议；纯发信无需 MX 记录，也无需独立 IP。 |
| `FORBIDDEN`（邮件设置页） | This page is restricted to administrators. | 此页面仅管理员可访问。 |
| `SEND_FAILED` | Test email failed to send ({sanitized detail}). | 测试邮件发送失败（{脱敏诊断信息}）。 |

---

## 5. 在途队列文件交集与集成注意项

基于对仓库真实分支与提交（`git diff` / `git merge-base`）的逐一核对，HIY-9 与其余在途/刚合入任务的文件交集如下：

| 关联单 / PR | 分支 / 提交状态 | 直接交集文件 | 集成与冲突处理注意项 |
| --- | --- | --- | --- |
| **PR #25**（HIY-69/72/77/79/82/92） | **已合入 `main`**（`b8691e1`，`v2.0.2`；另 `origin/main` 已含 PR #26 `157c0c6` HIY-87，无交集） | `package.json`、`src/payload.config.ts`、`src/app/(payload)/admin/importMap.js` | HIY-9 当前基于 `e5b52d1`，恢复开发前须先 rebase 到最新 `origin/main`：保留 `2.0.2` 版本号与 PR #25 的 `payload.config.ts` 变更，随后重跑 `pnpm payload generate:importmap` 注册新增 MFA/Email 组件。 |
| **PR #21**（HIY-48，编辑按集合授权） | 在途（`origin/hiyenwong/hiy-48-editor-collections`） | `src/collections/Users.ts`、`src/payload.config.ts`、`src/migrations/index.ts`、`src/payload-types.ts`、`src/app/(payload)/admin/importMap.js` | **高交集**：HIY-48 在 `Users.ts` 新增 `assignedCollections` 字段与 `RetrySaveButton`，在 `payload.config.ts` 新增 `beforeDashboard: AssignmentDashboard`，并新增迁移 `20261229_164029_editor_content_assignments`。合流时须保留双方字段与 `importMap`，按时间戳顺序排列 `migrations/index.ts`，并回归验证“受限 editor 经 TOTP 登录后集合授权生效且仍对 `emailSettings` 返回 403”。 |
| **PR #24**（HIY-81，保存中合并输入） | 在途（`origin/hiyenwong/hiy-81-save-merge`） | `src/collections/Users.ts`、`src/payload.config.ts`、`src/migrations/index.ts`、`src/payload-types.ts`、`src/app/(payload)/admin/importMap.js`、`tests/e2e/admin/setup.ts` | **高交集**：HIY-81 在 `Users.ts` 替换 `SaveButton` 为 `SaveKeepingChanges`，在 `payload.config.ts` 增加 `AutosaveSandbox`，新增迁移 `20261230_075415_hiy81_autosave_sandbox`，并改动 `tests/e2e/admin/setup.ts`。合流时须保留 `SaveKeepingChanges` 并统一 `setup.ts` 的无后门 TOTP 账号预置逻辑。 |
| **PR #20**（HIY-63，文章摘要/正文合并） | 在途（`origin/hiyenwong/hiy-63-article-body-merge`） | `src/migrations/index.ts`、`src/payload-types.ts` | 新增迁移 `20261229_170457_article_body_merge`。合并后须重新执行 `pnpm generate:types` 并校验其新增 E2E（`article-body-merge.spec.ts`）接入统一 TOTP 登录辅助函数。 |
| **HIY-78**（SQLite/libSQL 并发事务原子性） | 阻塞挂起（见 `b8691e1:docs/backend-defect-batch-report.md`） | **无直接代码文件交集**（HIY-9 不改动 `sqliteAdapter` 全局事务/WAL/busyTimeout 配置） | **架构耦合注意**：① HIY-9 迁移 `20261230_130803_hiy9_mfa_email.ts` 严禁依赖全局 `BEGIN IMMEDIATE` 假设；② MFA 关键写操作（`totpLastStep` 推进、`recoveryCodes` 单次消费、`sessionEpoch` 递增）当前以单条 `db.updateOne` 执行，待 HIY-78 解决底层原子事务问题后可升级为条件原子更新（CAS：`WHERE totp_last_step < :step`）以彻底消除毫秒级并发重放窗口。 |

---

## 6. 后续分层验证与全量门禁计划（复工后执行）

待项目管理确认本方案覆盖度、设计总监交付 Stitch 正式稿、完成 UI 对齐与 3.4 节 6 项后端审校修补后，按以下四层依次验证：

### 6.1 单元测试（Vitest：`pnpm test:unit`）
新增单测覆盖全部纯逻辑模块（不依赖数据库）：
- `tests/unit/mfa-totp.test.ts`：RFC 6238 官方 SHA-1 测试向量、Base32 编解码（含空白/大小写/非法字符）、`otpauth://` URI 编码、±1 步漂移边界、单调防重放 `isStepAllowed`。
- `tests/unit/mfa-crypto.test.ts`：AES-256-GCM 往返加解密、随机 IV 不可重复性、密文/AuthTag/IV 篡改拒绝、`MFA_SECRET_KEY` 优先与 `PAYLOAD_SECRET` 回退。
- `tests/unit/mfa-recovery.test.ts`：10 组格式校验（无 `0/O/1/I`）、大小写与连字符归一化、加盐哈希验证、单次消费后剩余集收缩与二次复用拒绝。
- `tests/unit/mfa-token-ratelimit.test.ts`：令牌签发/验签/过期/跨 `purpose` 拒绝、`jti` 单次消费防重放、5 次失败锁定与超时解锁、`TRUST_REVERSE_PROXY` IP 解析边界。
- `tests/unit/mfa-password.test.ts`：600k / 100k / 25k 迭代哈希兼容验证与错密码拒绝。
- `tests/unit/email-settings.test.ts`：`validateEmailSettings`（Resend 预设自动补全、Custom SMTP 必填校验、留空保留已有加密凭据、非法端口与邮箱拒绝、`defaultFromAddress` 域名提取）。
- 恢复并更新同源安全 Cookie 策略测试（验证仅接受有效 `session` 令牌且拒绝跨站与不安全方法）。

### 6.2 集成测试（Vitest：`pnpm test:int` / `pnpm test:coverage`，独立 SQLite + 本地 Mock SMTP）
- `tests/integration/cms/mfa-auth.test.ts`：
  - 首次登录强制绑定全链（`login` → `enroll-begin` 校验本地 PNG DataURL 且数据库仅存密文 → `enroll-verify` 激活与一次性恢复码）
  - 服务端硬拦截：未绑定用户、`mfa-challenge` 令牌、`mfa-enroll` 令牌直接请求 `/api/artworks`、`/api/users`、`/api/globals/emailSettings` 一律拒绝
  - 登录二次验证：合法 TOTP 通过、同时间步重放拒绝、±1 步有效、恢复码单次有效且二次拒绝
  - 找回密码：TOTP / 恢复码重置密码成功且旧会话（旧 `sessionEpoch`）立即失效；不存在邮箱 / 未绑定账号 / 错码均返回完全一致的 `400 RESET_FAILED`（防枚举）
  - 管理员重置他人 MFA（`admin` 成功并失效目标旧会话、`editor` 返回 `403`）与 `scripts/reset-mfa.ts` CLI 行为验证
  - 改造既有 14 个集成测试改用无后门真实 TOTP 登录辅助函数
- `tests/integration/cms/email-settings.test.ts`：
  - 权限校验：`admin` 可读写与测发，`editor` / 匿名访问 `GET`/`save`/`test` 一律 `403`/`401`
  - 加密与脱敏：SQLite 原始表 `email_settings.password_encrypted` 为 `v1.` 密文且不含明文；所有 API 响应永不返回密文或明文；留空密码再次保存保留原凭据
  - **本地 Mock SMTP 闭环**：在测试内起 `node:net` 轻量本地 SMTP 桩（支持 `EHLO`/`AUTH`/`MAIL FROM`/`RCPT TO`/`DATA`），验证 `testEmailSettingsEndpoint` 与 `sendNotificationEmail()` 实际发送双语测试邮件到目标收件人（默认管理员邮箱），并模拟认证失败/连接拒绝断言返回 `502 SEND_FAILED` 且错误详情不含密码明文
- `tests/integration/cms/hiy9-migration.test.ts`：
  - 在独立 SQLite 库验证迁移 `up` → 写入用户 MFA 与邮件设置 → `down`（验证 `email_settings` 表与 `users` 新增列完全移除且既有用户/内容数据无损）→ 再次 `up` 可幂等重建。

### 6.3 本地独立生产服真实浏览器 E2E（Playwright）
在独立临时数据库与媒体目录上构建并启动 `pnpm build && pnpm start`（分别覆盖根路径与 `BASE_PATH=/yyh` 子路径）：
- `tests/e2e/admin/mfa-enrollment-login.spec.ts`：首次登录强制跳转 `/admin/mfa-setup`、QR 图本地加载（拦截确认零外网二维码请求）、手动密钥复制、错码提示、真实 6 位 TOTP 激活、10 组恢复码展示一次、登出后二次登录（TOTP 与恢复码两种路径）及限流反馈。
- `tests/e2e/admin/mfa-password-reset.spec.ts`：通过 `/admin/forgot` 使用 TOTP/恢复码重置密码、确认旧浏览器上下文会话立即失效、未绑定账号提交返回统一失败提示。
- `tests/e2e/admin/email-settings.spec.ts`：管理员切换 `Resend` / `Custom SMTP` 预设、保存加密凭据（刷新后密码框为空且显示已配置）、向本地 Mock SMTP 触发测试发信并断言页面成功回执、核对 DNS 指引与用途边界文案可见；切换 `editor` 账号确认仪表盘无入口且直访 `/admin/email-settings` 显示无权态。
- 视口与无障碍：全流程在 `1440×900` 与 `320×640` 视口、中英双语切换及 `@axe-core/playwright` 下零严重违例。
- 全部既有后台 E2E（含 `setup.ts` 与 30 个 spec）切换至真实 TOTP 登录辅助函数并全绿通过。

### 6.4 全量发版门禁命令
复工完成全部实现与测试后，依次执行并留存日志：
1. `pnpm lint`
2. `pnpm typecheck`
3. `pnpm test:coverage`（全量单测 + 集成测试 + 覆盖率门禁）
4. `pnpm build`（验证生产构建与 `importMap` 完整）
5. `pnpm test:e2e:admin`（含 `PUBLIC_LOCALES=en,zh`）与 `pnpm test:e2e:admin:single`
6. `pnpm test:e2e:public` 与 `pnpm test:e2e:public:bilingual`（确认前台无回归）
7. 独立 PR 审查与 QA 验收通过后再行合并与部署。

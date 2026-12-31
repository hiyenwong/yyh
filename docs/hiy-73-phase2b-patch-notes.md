# HIY-73 阶段二 PR 2B：`payload@3.94.2` 最小 `pinned-patch` 说明、回滚与 Rebase 核对单

> **适用范围**：HIY-73 阶段二拆包方案中的 **PR 2B**（已基于 `origin/main` `f7d2eee7` 完成 PR #21 / PR #32 / PR #34 合流 rebase，当前仍保持 Draft 待总监 delta 复核放行转 Ready）。
> **红线声明**：本次仅对精确锁定的 `payload@3.94.2` 打补丁，**严禁**且**未触碰** `@payloadcms/db-sqlite`、`@payloadcms/drizzle`、`@libsql/client`、`@payloadcms/next` 的任何源码或版本；未引入任何数据库 schema 变更或迁移文件。

---

## 1. 精确锁定配置与 7 项补丁文件清单（严格限定 §3.2）

### 1.1 版本与补丁锁死方式

- `package.json`：`dependencies.payload` 保持精确版本 `"3.94.2"`（禁止 `^` / `~` 范围符，未改动任何其他依赖版本）。
- `pnpm-workspace.yaml`：`pnpm@10.31.0` 的 `pnpm patch-commit` 将补丁声明写入 `patchedDependencies`（与仓库已有的 `onlyBuiltDependencies` / `useNodeVersion` 同处）：
  ```yaml
  patchedDependencies:
    payload@3.94.2: patches/payload@3.94.2.patch
  ```
- `patches/payload@3.94.2.patch` 与 `pnpm-lock.yaml`（含 `patch_hash`）同步提交，CI 与部署链路均通过 `pnpm install --frozen-lockfile` 强校验补丁完整性。

### 1.2 补丁所涉 7 项上传生命周期文件清单（共 10 个 `.js` 文件，100% 对应预研方案 §3.2）

| §3.2 序号 | `payload@3.94.2` 补丁文件路径 | 最小改动摘要 |
|---|---|---|
| **1** | `dist/uploads/image-resizing/createImageSizes.js` | 移除生成衍生图时遇到同名文件立即 `fs.unlink(imagePath)` 的破坏性逻辑，避免在校验/写库前删毁旧缩略图。 |
| **2** | `dist/uploads/generateFileData.js` | 本地文件重处理（裁剪/焦点变更）不再强制 `overwriteExistingFiles = true`，改由 `getSafeFileName` 分配全新不可变文件名，杜绝原地覆盖旧图。 |
| **3** | `dist/uploads/saveBufferToFile.js` | 改为写入同目录唯一临时文件（`${filePath}.payload-tmp-<uuid>`）再原子 `fs.rename` 至目标路径，失败在 `catch` 清理临时文件，防止半写损坏。 |
| **4** | `dist/uploads/uploadFiles.js` | ① `sourcePath` 拷贝同样改为 tmp + `rename`；② 写入过程实时登记 `fileTx.createdPaths` / `committedPaths`，部分写盘失败立即回滚本次已写文件；③ 提供操作级 `acquireFileTx` / `commitFileTx` / `rollbackFileTx` / `cleanupCreatedFiles` / `flushDeferredDeletes` / `runOperationFinally` 辅助函数（内置 `getActiveTransactionID` 屏蔽 `initTransaction` 在无事务时留下的 `Promise<null>`）。 |
| **5** | `dist/collections/operations/utilities/update.js` | ① 将早期的 `deleteAssociatedFiles` 改为登记到 `fileTx.deferredDeletes`（暂不删旧图）；② 将 `uploadFiles` 后移至全部 `beforeValidate`、`beforeChange`（集合 + 字段级验证）通过之后、`db.updateOne` 之前。 |
| **6** | `dist/collections/operations/create.js`<br>`dist/collections/operations/updateByID.js`<br>`dist/collections/operations/update.js` | ① 在 `initTransaction` 后获取 `fileTxHandle`；② 在 `commitTransaction` **成功之后**执行 `commitFileTx`（按 `committedPaths` 保护集合安全删除旧文件，删除异常仅打日志不改判 500）；③ 在 `catch`（含批量 `update.js` 单文档 `catch`）中于 `killTransaction` 后执行 `rollbackFileTx`（先触发应用层非事务补偿回调，再确定性删除 `createdPaths`，绝不执行 `deferredDeletes`）；④ 在 `finally` 中执行 `runOperationFinally`，确保 REST 与 Local API 均同步释放同 ID 写锁。 |
| **7** | `dist/collections/operations/deleteByID.js`<br>`dist/collections/operations/delete.js` | 将 `deleteAssociatedFiles` 从 `db.deleteOne` 之前移至 `commitTransaction` 成功之后通过 `commitFileTx` / `flushDeferredDeletes` 执行，确保删除 DB 失败或提交失败时旧文件零丢失。 |

### 1.3 应用层协同模块（仓库 `src/`，非 patch）

- `src/lib/media/media-write-lock.ts`：直接复用 HIY-78 `src/lib/payload/serialized-write.ts` 的 `holdWriteLock` / `releaseWriteLock` / `writeTargetKey`（同一 `collection:media:<id>` 共享同一个进程内 `writeQueues` 队列与 `req.context.hiy78WriteLock` 重入状态，彻底消除双 `Map` 互斥失效），经 `registerOperationFinally` 在补丁 `finally` 中同步释放。
- `src/lib/media/media-rollback.ts`：直接复用 `src/lib/payload/serialized-write.ts` 的 `withSerializedWrite`、`evictSqliteClient`、`verifyOnDisk`、`adapterDatabasePath`、`sqliteTableName`、`quoteIdent`、`isDatabaseOrUnknownError`，实现非事务 SQLite（`!hadTransaction`）下 `media` 写失败的精确行补偿与独立只读核验；极端补偿失败时输出 `HIY73_MEDIA_COMPENSATION_FAILED` 告警并置 `__payloadPreserveCreatedFilesOnError = true` 保留新文件避免 DB 断链，同时绝不删旧文件。
- `src/collections/Media.ts`：保留 PR #21 `guardEditorMedia` 严居 `beforeOperation` 首位与 PR #34 `upload.handlers: [handleMissingMediaFile]`，挂载 `acquireMediaWriteLock`、`captureMediaRollbackSnapshot`、`recordCreatedMediaId`；不再在 `src/fields/language-pair.ts` 保留重复的 `nestedPairRequest` 隔离代码（直接复用 PR #34 的 `src/fields/publishing.ts` `nestedRequest`）。

---

## 2. 未来 Payload 升级核查清单

每次升级 `payload`（以及同步升级 `@payloadcms/*` 子包）时，pnpm 会因版本变更显式报错而不会静默丢弃补丁。升级前须逐项核查：

1. **逐项核查上游源码是否已原生修复以下 7 点**：
   - [ ] `createImageSizes.js` 是否已停止在生成阶段提前 `fs.unlink(imagePath)`；
   - [ ] `generateFileData.js` 在本地裁剪/改焦点时是否已不再强制 `overwriteExistingFiles = true`；
   - [ ] `saveBufferToFile.js` 是否已采用临时文件 + `fs.rename` 原子落盘；
   - [ ] `uploadFiles.js` 在多文件写盘中途失败时是否清理本次已写入的半成品文件；
   - [ ] `collections/operations/utilities/update.js` 是否已将 `uploadFiles` 移至 `beforeChange` 集合及字段验证之后，并将 `deleteAssociatedFiles` 推迟至提交后；
   - [ ] `create.js` / `updateByID.js` / `update.js` 是否在 `commitTransaction` 后删旧、在 `catch`（含批量单文档失败）清理本次新写文件；
   - [ ] `deleteByID.js` / `delete.js` 是否已将 `deleteAssociatedFiles` 移至 `commitTransaction` 之后。
2. **如上游已全部修复**：删除 `patches/payload@3.94.2.patch` 与 `pnpm-workspace.yaml` 中的 `patchedDependencies` 条目，确认应用层补偿/写锁仍可挂接或由上游原生 `afterCommit`/`onRollback` 接管。
3. **如上游仅部分修复或尚未修复**：执行 `pnpm patch payload@<new-version>` 重做最小 diff，`pnpm patch-commit` 刷新 `patches/` 与 `pnpm-lock.yaml`。
4. **强制回归验证**：运行 `pnpm install --frozen-lockfile`、`pnpm lint`、`pnpm typecheck`、`pnpm test:coverage`（必须包含 `tests/integration/cms/media-atomicity-failure-matrix.test.ts` F01–F14 全绿）与 `pnpm build`。

---

## 3. 单提交 `git revert` 无迁移回滚路径

PR 2B **不修改数据库 schema、不新增或变更任何 `src/migrations/*` 文件、不改变线上存储目录结构**。若上线后发现任何异常，可单提交安全回滚：

```bash
git revert <pr-2b-merge-or-squash-commit-sha>
pnpm install --frozen-lockfile
pnpm test:coverage && pnpm build
```

回滚后效果：
- `patches/payload@3.94.2.patch`、`pnpm-workspace.yaml` 的 `patchedDependencies`、`pnpm-lock.yaml` 的 `patch_hash`、`src/lib/media/media-write-lock.ts`、`src/lib/media/media-rollback.ts` 及 `Media.ts` 对应挂载点一并撤回；
- **无需执行任何数据库回滚或数据修复**；
- 阶段一 `beforeOperation` 防线（`refusePairedSaveBeforeUpload` + `refuseMediaSaveBeforeUpload`）与 PR 2A 的旧文件名 `GET 404` handler 独立保留生效。

---

## 4. 基于 post-#34/#21/#32 `main`（`f7d2eee7`）的 3 项必改 Rebase 落实清单

本 PR 已基于 `origin/main` `f7d2eee7dd04a2eced34f696e29e81214f14e1f`（含 PR #21 `35cdf52`、PR #32 `e8c597e`、PR #34 `f7d2eee7`）完成 rebase，总监 3 项必改已全部落实（当前严格保持 **Draft** 待 delta 复核放行转 Ready）：

### 4.1 必改 ① — 对 PR #34（HIY-73 Phase 2A）去重
- [x] 已彻底丢弃 PR #35 在 `src/fields/language-pair.ts` 中的重复 `nestedPairRequest` 改动（本 PR 对 `src/fields/language-pair.ts` 与 `src/fields/publishing.ts` 零 diff）；
- [x] 保留 PR #34 的 `src/fields/publishing.ts` `nestedRequest` 上传状态隔离，并保留 `src/collections/Media.ts` 中的 `upload.handlers: [handleMissingMediaFile]`；
- [x] 将 `tests/integration/cms/media-atomicity-failure-matrix.test.ts` 中 F13 对已清理旧文件名的断言收紧为精确 `expect(await fetchFileStatus(oldName)).toBe(404)`，与 PR #34 G01–G07 联合验证通过。

### 4.2 必改 ② — 对 PR #21（HIY-48）保守卫首位
- [x] `src/collections/Media.ts` 的 `hooks.beforeOperation` 确保 **`guardEditorMedia` 严居首位**：
  `[guardEditorMedia, rememberPair, validateUploadHook, acquireMediaWriteLock, refusePairedSaveBeforeUpload('immediate'), refuseMediaSaveBeforeUpload, captureMediaRollbackSnapshot]`
  （确保无权限编辑员在解码、占锁、读快照前立即被 403 拒绝）；
- [x] 完整保留 PR #21 对 `Media.ts` 的 `access`、`endpoints`、`beforeDelete`、`admin.components` 改动；
- [x] 确认 `tests/integration/cms/media-atomicity-failure-matrix.test.ts` 中测试账号全部使用 `role: 'admin'`。

### 4.3 必改 ③ — 对 PR #32（HIY-78）共享同一锁与驱逐模块
- [x] `src/lib/media/media-write-lock.ts` 移除本地 `writeQueues` 副本，直接委托复用 `src/lib/payload/serialized-write.ts` 的 `{ holdWriteLock, releaseWriteLock, writeTargetKey, defaultLockWatchdogMs }`，同一 `collection:media:<id>` 共享同一个进程内 `writeQueues` 队列；
- [x] `src/lib/media/media-rollback.ts` 移除本地驱逐与读回副本，直接复用 `src/lib/payload/serialized-write.ts` 的 `{ withSerializedWrite, evictSqliteClient, verifyOnDisk, adapterDatabasePath, sqliteTableName, quoteIdent, isDatabaseOrUnknownError }`；
- [x] 在 `tests/unit/media-write-lock-and-rollback.test.ts` 新增双向共享队列与同请求重入断言，验证 `acquireMediaWriteLock` 与 `withSerializedWrite('collection:media:<id>')` 互斥且同请求重入无死锁。

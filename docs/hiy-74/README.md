# HIY-74 原生批量下线

## PR #13 复审修正：公开错误原因

逐条失败仅在错误是 Payload APIError 且 isPublic 严格为 true 时，返回原始 message 和 isPublic:true（编辑锁、无权限、校验等）。其他失败，包括数据库/存储、补存、仍然公开检查和只有同名 isPublic 属性的普通 Error，继续返回 Something went wrong. 和 isPublic:false；详细原因仍只写服务器日志。

Node 24.22.3 下，锁定、无权限及校验原文断言在修改前 3 条失败，修改后通过。相关批量下线及 HIY-75 还原集成回归共 65 条通过；逐 SQL 写入单次/持续故障注入另外断言响应不含 Failed query、SQL 或注入细节，内部错误及非公开 APIError 均维持通用提示。本轮不提前进行完整后台 E2E、混合锁定浏览器验收或提交 QA；这些由 QA 在差异复审通过后执行。

基于 `origin/main` d0fcd7c（包含 HIY-75 的 6a60f7b），独立分支 `hiy-74-native-bulk-unpublish`。本次只改金句及五个双语集合的 PATCH `/`；保留原生按钮、确认窗口、文案、docs/errors/message 契约，不改 PR #5。

## 批准方案

仅拦截 data 恰为 `{_status:'draft'}`、有 where、没有 draft=true 的请求，其余交回该集合注册的默认处理函数，原始 body 不消费。只删除 where.and 第一项精确匹配的原生 `{_status:{not_equals:'draft'}}`，保留全部用户状态条件与嵌套 AND/OR。

确认请求到达服务器时，用当前 locale、draft:true、fallbackLocale:false、overrideAccess:false、不分页固定目标 ID，忽略请求的页码和 limit。全语言最新版本同列表/编辑页一样限定 latest:true，不把普通历史版本当作最新稿。逐条顺序处理；主记录没有任何公开语言的条目跳过，不计成功。他人持有有效编辑锁时，整条拒绝，不先写保底版本；其余条目继续。

每条先读取全语言最新版本并留在内存，再用 db.createVersion 写同内容保底草稿（金句标量 draft，双语 en/zh 都为 draft）。保底时间严格晚于最新版本，避免毫秒相同使 Payload 选择原始版本覆盖。按 ID 调原生 payload.update，只提交 `_status:'draft'`、unpublishAllLocales:true、overrideAccess:false、overrideLock:false。再次读取主记录，确认所有语言均不公开后才可计成功；若最新版本内容变了，补存原内容草稿。内容比较排除状态和版本时间等元数据，状态变化本身不会导致补存。完成后遵循 maxPerDoc 清理，失败时保留历史并记录集合、ID、原因，返回通用错误。全部成功 200，任何条目失败 400。

Payload 3.94.2 的原生 unpublish 会更新最新版本，版本保底因此必须在 update 前创建。它在版本写入失败时可能回退重建版本并自行清理；本处理器不改 Payload 配置或事务选项，只在确认及内容恢复完成后主动清理。持续存储失败可能使编辑器暂时打不开完整最新稿，但原始完整稿仍在历史中；失败不声称成功。按批准方案依赖编辑锁降低极窄并发窗口，不引入事务、预览或确认凭据。

## 调研证据

`research/` 是 `/tmp/yyh-review/hiy74/` 三份只读参考的原样副本；原探针只归档为 txt，不导入、不执行。包含旧事务对比并不表示采用事务方案。

`reproduction-red.log` 记录本分支写实现前，四个复现在 main 上全部失败：最新稿搜索漏下线、公开稿反向误匹配、自动状态条件误过滤、双语未全部下线。修复后同一组测试通过。

## 验证

Node 24.22.3。新增集成测试 `tests/integration/cms/bulk-unpublish.test.ts` 包括：

- 四复现、反向搜索、用户 not_equals draft / equals published、嵌套 AND/OR。
- 跨页全选及手选 23 条（请求仍带 limit=20/page=2）；未公开条目不计成功。
- 五个双语集合的仅英文、仅中文、双语、一语已下线；金句仅英文、仅中文及双语。
- 锁定条目整条和历史不变，其余成功；未登录及 update access 拒绝。
- 默认批量发布、批量编辑、draft=true 请求实际调用默认处理函数。
- 金句无关无效 URL 不阻止下线，状态变化不多补一版，版本上限清理；原生更新未生效不计成功。
- 金句 10 个、文章 12 个正常路径 SQL 写入位置，分别注入单次及持续失败。每个已执行写入后以未登录访客读取两种语言，均无草稿泄露；每轮历史均含完整最新稿，仍公开的条目均返回 400 且 docs 为空。Payload 可从部分单次错误恢复，只有实际下线并保全内容才返回成功。

故障日志由测试自动生成于 `test-results/hiy74/{quotes,articles}-faults.log`；归档结果见同目录下的 `*-faults.log`。

最终本地检查（均为 Node 24.22.3）：

| 检查 | 结果 |
| --- | --- |
| pnpm lint | 通过 |
| pnpm typecheck | 通过 |
| pnpm test:coverage | 39 文件、326 用例通过；语句 94.18%、分支 89.15%、函数 96.61%、行 96.18% |
| pnpm test:e2e:admin tests/e2e/admin/bulk-unpublish.spec.ts | Chromium 2/2 通过，19.3 秒；搜索及状态筛选跨 22 条/3 页，确认、重开编辑、访客刷新 |
| pnpm test:e2e:admin tests/e2e/admin/revert-to-published.spec.ts tests/e2e/admin/languages.spec.ts tests/e2e/admin/publishing.spec.ts | Chromium 25/25 通过，35.7 秒；含 HIY-75 金句/首页及五集合还原回归 |
| pnpm build | 本地 fixture 内容及隔离测试数据库，Next 16.5.1 构建通过 |

`screenshots/` 保存原生搜索列表与确认窗口、状态筛选列表与确认窗口。浏览器测试等候搜索 debounce 后的 URL 及最新稿行，避免误选未过滤列表；原生 CheckboxInput 实际可访问名称为 select-all，因此按其稳定 DOM ID 操作。

未运行整个 admin/public E2E 套件；未接触生产环境；未提交 QA。HIY-74 在 #5 之前合入；#5 的旧拦截及最终 D1 浏览器回归由 #5 后续处理，本次不动。CI 结果及精确 HEAD 由 PR/交接回报提供，避免在提交内自引用 SHA。

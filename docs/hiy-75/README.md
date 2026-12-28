# HIY-75 识别查询（金句 + 首页）

文件：
- quotes-leak.sql —— 金句
- home-leak.sql —— 首页（首页是全局，没有 parent 列，表为 _home_page_v / _home_page_v_locales）

运行：只在**备份副本**上，只读打开：
    sqlite3 -readonly -header /path/to/backup-copy.db < quotes-leak.sql
    sqlite3 -readonly -header /path/to/backup-copy.db < home-leak.sql
两个文件都只有一条 WITH ... SELECT，不含任何写入语句；不读取 users 表，输出里没有账号、邮箱等用户信息。

适用表结构：main c420b5b（PR #5 合并前）。依赖这些表和列：
`_quotes_v`(id, parent_id, version__status, snapshot, updated_at)、`_quotes_v_locales`(_parent_id, _locale, version_text)、
`_home_page_v`(id, version__status, snapshot, updated_at)、`_home_page_v_locales`(_parent_id, _locale, version_introduction)。
PR #5 合并后会多出 _other_ 虚拟字段和新的版本上限，列名可能变化，到时需重新核对。

查询口径：把同一条记录相邻的两个“已发布”版本逐语言比较。列出这样的发布：
只有一种语言的文字变了（且变化前不是空）、另一种语言没变；新文字曾出现在一个更早的“草稿”版本里；新文字此前从未出现在任何已发布版本里（排除“改回旧文字”）。
这正是“还原按钮把另一种语言草稿一并公开”留下的形状。

结果列：
- quote_id（仅金句）：金句 ID
- published_version：这次发布产生的版本 ID
- published_at：发布时间（UTC）
- language：被改动的语言（en / zh）
- text_before：上一个已发布版本里该语言的文字
- text_that_went_public：这次公开的新文字——请人工判断它是不是一份“没写完的草稿”

误报（会多列）：编辑者正常只发布一种语言、且另一种语言本来就没改，也是同样形状，会被列出。所以结果是候选清单，不是确诊；请内容负责人逐条看 text_that_went_public 是否写完。
漏报（会漏掉）：
1. 版本有上限（金句、首页各 25），更早的发布版本已被清除，查不到；
2. 两种语言草稿同时被公开，或泄露的那种语言文字恰好和之前已发布的文字相同；
3. 泄露的是共享字段（出处、关联、简介年份等，非语言字段）——这类按钮不会泄露（实测），查询也不看；
4. 没有 text_before（第一次发布某语言）的不查；
5. 数据库不记录点击时的界面语言，无法区分“按钮泄露”和“普通发布”。

本地验证（在本机测试库上，用我制造的泄露）：
- 金句：按钮泄露的库报出 1 行（quote 1，en，PUB-EN → DRAFT-EN unfinished）；整条下线后只发布中文的库报出 1 行（EN-live → EN-retired-text）；空库 0 行。
- 首页：按钮泄露的库报出 1 行（en，PUB-EN → DRAFT-EN unfinished）；矩阵库报出 2 行（8: en、12: zh，均为制造的泄露）；空库 0 行。
- 两个“改回旧文字”的发布没有被报出（NOT EXISTS 条件）。

## 截图（后台状态栏和确认窗口，修复前 = main c420b5b，修复后 = 本分支）

`screenshots/{quote,home}-{en,zh}-{bar,modal}-{before,after}.png`，由 `tests/e2e/admin/revert-to-published.spec.ts` 在设置 `REVERT_SHOTS=<目录>` 时生成。位置、文字、确认窗口一致；唯一差别是页面上的“最后修改时间/创建时间”。

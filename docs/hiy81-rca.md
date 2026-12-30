# HIY-81 根因分析：后台保存请求返回前在富文本正文继续打字会静默丢失

日期：2026-12-30　范围：只读调查（未改产品代码）+ 可复现失败测试 `tests/e2e/admin/hiy81-inflight-typing.spec.ts`
基线：`origin/main` = `53a3d73`（含 PR #5 双语并排、#15/#16/#17）。本机无 Linear CLI，按标题现象复现并确认。

## 结论（TL;DR）

保存按钮发起 PATCH 时，Payload 表单**快照当前表单值**发出请求；请求进行中 Lexical 富文本编辑器**保持可输入**（`contenteditable` 不收禁用影响，而普通输入框会被 `disabled`，这是富文本特有的原因）。保存返回后，编辑视图把**服务器返回的保存时点文档**当作权威状态整体合并回表单（`acceptValues: true`），把用户飞行中输入的文字从表单状态里抹掉；`modified` 同时被重置为 false。于是出现两种表现，取决于 Lexical 的 500ms 延迟回写是否已把新输入同步进表单：

1. **孤儿文本（本次复现的主导路径）**：编辑器里看得见新输入，但表单已不记得它——保存按钮变灰（不能再保存）、刷新/离开页面时不触发"有未保存修改"提示，文字无声消失，服务器与草稿里都没有。
2. **可见回退**：若新输入已先同步进表单值，返回时 Lexical 检测到 `initialValue` 变化会重挂编辑器，编辑器内容被保存时点的文本替换，新输入当场从屏幕上消失。

项目自己早已察觉此行为：`tests/e2e/admin/save-twice.spec.ts:45` 的注释"Typing before the answer of a save arrives lets the page replace the text with the answer"，但现有测试选择绕开（等返回再打字），产品里没有任何防护或提示。

## 复现

`tests/e2e/admin/hiy81-inflight-typing.spec.ts`（新增，2 个用例，当前均失败）：

- Playwright 真实 dev 服务器，`page.route` 将 `PATCH /api/articles/:id` 延迟 2 秒；
- 用例 1：正文打字 → 点保存 → 飞行中再打字（断言编辑器仍含新句且"Save Draft"重新可用，然后二次保存断言服务器草稿含新句）→ **失败在 `toBeEnabled`：返回后按钮保持禁用**；
- 用例 2：带初稿正文打开 → 保存 → 飞行中打字 → 断言返回后表单仍视为有未保存修改（刷新后文字仍在）→ **同样失败在 `toBeEnabled`**。

调查过程中的探测还确认：

- 保存进行中普通输入框（如标题）带 `disabled` 属性（真实用户基本打不进字，属"意外受保护"）；富文本 `contenteditable` 保持 `true`，真实用户可以继续打字；
- 用 CDP 绕过 `disabled` 往标题里打的字，DOM 显示在输入框里、按钮也亮着，但**第二次保存发给服务器的仍是无该文字的保存时点值**——表单状态与屏幕显示的背离是同一合并机制，只是对普通字段用户很难触发；
- 服务器收到的永远是保存发起时点的快照：飞行中输入从未发往服务器，返回的 `doc` 里也没有它。

环境备注：本规格可用常规 `pnpm test:e2e:admin` 跑。stock `playwright.admin.config.ts` 的 webServer 门禁存在一个先有鸡先有蛋问题——`/api/health` 以只读方式开 SQLite，全新测试库在 `globalSetup` 的 migrate 之前不存在，webServer 等不到 200（本次调查用复用已起 dev 服务器 + 已迁移库的方式绕过，未改产品代码）。

## 事件序列

以中文正文（`body`）为例，保存发起时已有内容 A，用户继续打 B：

1. `SaveButton`（`@payloadcms/ui/dist/elements/SaveButton/index.js:44`）调 `submit()`，默认 `disableFormWhileProcessing: true` → `setProcessing(true)`。
2. `Form.submit`（`node_modules/@payloadcms/ui/dist/forms/Form/index.js:258`）`reduceFieldsToValues(contextRef.current.fields, true)` **快照表单值**（A），随后 `createFormData` 发出 `PATCH /api/articles/:id?locale=zh&draft=true`。
3. 请求在途（本仓库双语保存更慢：见下"PR #5 时序"）。期间用户继续打字 B：
   - Lexical 的 `onChange` 经 `runDeprioritized`（默认 500ms 空闲延迟，`@payloadcms/richtext-lexical/dist/field/Field.js:104`）把编辑器状态写入表单字段；
   - `useField().disabled = processing || initializing`（`forms/useField/index.js`）对普通字段生效（输入框 `disabled`），但 Lexical 字段的 `readOnly` 并未体现在 `contenteditable` 上——**编辑器在保存期间始终可输入**（实测 `contenteditable="true"`）。
4. 服务器返回保存时点文档（body = A）。编辑视图 `onSave`（`views/Edit/index.js:296-343`）用返回的 `document` 再向服务器取一份 form-state（`getFormState`），`Form.submit` 以 `MERGE_SERVER_STATE` + **`acceptValues: true`** 合并（`forms/Form/fieldReducer.js:198`、`mergeServerFormState.js:69`：`acceptValues === true` 时无条件接受服务器值）→ 表单字段 `body` 被覆盖为 A，B 从表单状态消失。
5. 同一处 `submit`（`forms/Form/index.js:331-334`）在 `modifiedWhileProcessingRef` 为 false 时 `setModified(false)`。该 ref 只有 `backgroundProcessing`（autosave 才置位）时才被置位，**手动保存期间打字不会置位** → `modified` 被重置为 false：保存按钮变灰、"未保存修改"离开提示消失。
6. 表现分叉：
   - 若 B 在返回前已写入表单值：Lexical `handleInitialValueChange`（`richtext-lexical/dist/field/Field.js:116-136`）发现 `initialValue` 变为 A 且与编辑器内容不等 → 重挂编辑器 → 屏幕上 B 消失；
   - 若 B 尚未写入表单值（500ms 延迟未 flush）：无重挂，B 留在屏幕上成为孤儿——表单、草稿、服务器都没有，且无任何提示（本次两个失败用例实测到此路径）。

## 涉及组件 / 文件

产品代码：

- `src/collections/bilingual.ts` — `languagePairs(...)` 把 `body` 渲染为中英双栏（`language-pair--of-body`），并挂 `savePairedLanguage('language-drafts')` 等钩子；
- `src/fields/language-pair.ts` — 双语保存的服务端机制（见下节）；
- 后台编辑页组件（`LanguagePair.tsx`、`SaveAtOnce.tsx` 等）不直接参与该缺陷。

第三方（Payload 3.94.2，行为源码级确认）：

- `@payloadcms/ui` `forms/Form/index.js`（提交快照、成功后 `MERGE_SERVER_STATE` + `setModified(false)`）；
- `@payloadcms/ui` `forms/Form/mergeServerFormState.js`（`acceptValues === true` 时服务器值权威）；
- `@payloadcms/ui` `views/Edit/index.js`（`onSave` 用返回文档重建 form-state）；
- `@payloadcms/richtext-lexical` `field/Field.js`（500ms 延迟回写、`initialValue` 变化重挂编辑器；保存期间不收 `disabled`）。

## 丢失内容的去向

飞行中输入 B 只存在于两处：Lexical 编辑器内存状态与（可能）表单字段值。保存返回后表单值被保存时点快照覆盖，`modified` 复位；编辑器内存状态要么被重挂替换，要么作为孤儿留到下一次重挂/刷新/离开页面时消失。B 从未进入请求体，服务器与版本草稿里都不存在——**不可找回**。

## PR #5（双语并排保存）的关联

- PR #5 不是根因（纯 Payload 默认保存路径即有缺陷），但**显著放大了窗口与后果**：
  - 保存是两次写入：中文在 PATCH 主请求里写，英文由 afterChange 钩子 `savePairedLanguage`（`language-pair.ts:412-425` → `savePairedText:366-407`）以 `isPairWrite` 嵌套 update 再写一次，响应要等到英文写完才返回——在途时间 ≈ 两次写 + 一次对侧读取；
  - 响应里带有 `_other_*`（英文文本）、`_base_*`（下一次保存的基线）、`_original_*`（已存中文）等虚拟字段，返回合并是 HIY-15 基线/冲突检测（`refuseChanged` 409）能工作的前提——**任何修复必须继续让响应里的这些字段进入表单**；
  - 英文栏（`_other_body`）是同一场缺陷的受害者（虚拟字段同样被保存时点值覆盖），飞行中打的英文字同样丢失。
- 时序备注：`_base_*` 基线来自保存时点。若修复采用"保留飞行中修改"的合并，`isModified` 字段与 `_original_*`/`_base_*` 的后续传递需要一并核对，否则可能把 HIY-15 的"别人改过后 409 拒绝"误判或漏判。

## 与排队中 PR #21（HIY-48 编辑分配）的冲突评估

- PR #21 主要动 `src/access/*`、`src/collections/bilingual.ts`、`src/components/admin/*`（含 `LanguagePair.tsx` 加 `hasSavePermission` 判断）与测试基建，**不触碰 Payload 表单保存/合并路径**；缺陷机制本身在 #21 合并后原样存在（权限只决定能不能保存，不决定在途合并行为）。
- 冲突面：若修复落在服务端 `language-pair.ts`/`bilingual.ts`（如响应合并策略、钩子时序），与 #21 对 `bilingual.ts` 的改动需要 rebase 协调；若修复落在后台组件（保存期间禁用富文本、覆盖合并行为），与 #21 的组件改动交集很小，但建议让 #21 先落定再合修复，减少二次冲突。
- #21 引入的"未分配账号只读"场景反而让"保存期间可输入但保存不了"的错觉更容易出现（只读账号看到按钮禁用的原因不直观），修复文案/提示时注意区分。

## 修复候选（按侵入度排序）

1. **保存期间真正禁用富文本输入**（最小、与 Payload 手动保存语义一致）：让 Lexical 字段在 `processing` 时进入只读（`contenteditable=false`），或给编辑器加透明遮罩。用户打不进字就不会丢；但英文栏、嵌套 drawer 内字段也要覆盖，且对"已经打了字才发现点了保存"的用户没有帮助。可与 2/3 叠加。
2. **返回后仅更新未再修改的字段**（对齐 Payload autosave 语义）：手动保存的合并改用 `acceptValues: { overrideLocalChanges: false }`（autosave 即如此，`exports/client/index.js` 中 `acceptValues:{overrideLocalChanges:!1}` 与 `disableFormWhileProcessing:!1}`），`mergeServerFormState` 已有 `isModified` 保护分支。代价/风险：保存前用户改过的字段在保存后保留客户端原值（内容相同，仅失去服务器端归一化）；必须验证 `_other_*`/`_base_*`/`_original_*` 虚拟字段仍被接受（它们不会被用户修改，`isModified` 为 false），并回归 HIY-15 的连续保存、409 冲突、失败重存（`save-twice.spec.ts` 全套）。
3. **合并前做 diff**：比较 `prevFormState`（提交时快照）与当前状态，仅对提交后未再变化的字段接受服务器值；对变化字段保留客户端值并保持 `modified=true`（可再弹一条"保存期间有新的修改，已保留"提示）。最贴合用户预期，但需自定义 `onSuccess`/合并逻辑，维护成本高。
4. **保存期间把输入排队**：不阻止输入，把飞行中的变更保留为待保存队列，返回后自动重发一次保存。体感最好，但实现与边界（冲突 409、发布流程）最复杂。

倾向：先做 1 + 2 的组合（禁输入 + 保留未保存修改），用 `hiy81-inflight-typing.spec.ts` 转绿作为验收，并跑全量 admin e2e 防 HIY-15 回归。

## 触发概率与影响面

- **触发条件**：保存请求有足够在途时间（慢网络、服务器忙、正文大、媒体上传；本仓库双语保存天然更慢）且用户在等待期间继续打字。日常快速保存（<1s）窗口小，但编辑器打字是连续行为，"点完保存顺手继续打"是高频动作。
- **影响范围**：所有用 Lexical 富文本的配对字段（`articles.body/summary` 及全部 `isPaired` 集合、globals 的富文本）+ 英文虚拟栏；普通文本/选择字段因 `disabled` 基本不受累（仅 CDP/辅助技术绕过时可出现表单与显示背离）。
- **影响程度**：内容**永久丢失且无提示**（草稿、版本、服务器皆无），对编辑中长文的影响最大；属数据丢失级缺陷，建议优先级高。
- **现有测试缺口**：`save-twice.spec.ts` 注释已知该行为但绕开；新增 `hiy81-inflight-typing.spec.ts` 两条用例在修复前应保持红色作为验收标准。

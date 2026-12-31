# HIY-93 纯只读排查与修复方案（金句 Quotes + 首页 HomePage 共用字段冲突防护）

- **基准基线**：`origin/main` @ `f7d2eee7`（已合入 HIY-48 `35cdf52`、HIY-78 应用层缓解 PR #32 `e8c597e`、HIY-73 Phase 2A PR #34 `f7d2eee7`）
- **文档性质**：纯只读源码排查与设计评审文档（未修改任何业务代码、测试代码或配置文件；未 push、未开 PR）
- **评审目标**：提交 **YYH网站总监** 评审以下结论与设计（含少量 409 中文/英文错误文案确认），评审通过后再开工编码实现。

---

## 执行摘要（TL;DR）

1. **金句（`Quotes`）根因定论**：已 100% 源码定位并打通全链路。后台 `PublishMenu` + `english-publish.ts` + `language-pair.ts` + `publish-one-language.ts` 仅对**本地化文本字段**（`text`、`author`）建立了 `_orig_*` / `_base_*` 表单基线校验与单语保留回写，对**非 localized 共用字段**（`sourceUrl`、`sourceArticle`）**既无前端基线快照，也无服务端冲突校验，也无单语回写保护**。由此导致两条必现缺陷：
   - **链路 A（静默错发/带出他人草稿）**：旧编辑页未改表单（`isModified === false`）点击「发布到英文」（或直接调用省略共用字段的 API），请求体不含 `sourceUrl`/`sourceArticle`，Payload 从最新草稿版本自动合入他人刚保存的未审核共用字段并直接公开上线（HTTP 200）。
   - **链路 B（静默覆盖他人改动）**：旧编辑页已改任意本地化文字后点击「发布到英文」（Step 1 草稿保存发送整张旧表单），或点击「发布到简体中文」/「发布更改」/「保存草稿」，表单携带的陈旧 `sourceUrl`/`sourceArticle` 直接覆盖他人刚改过的草稿或线上公开值。
2. **首页（`HomePage` Global）排查定论**：**100% 同源受影响，且影响面更大（11 个非 localized 共用字段，覆盖 5 个 Tab）**。`HomePage` 与 `Quotes` 共用完全相同的 `PublishMenu`、`english-publish.ts`、`refusePairedPublication('shared-status')` 与 `publishOneLanguage`。包括 `featuredPortrait`、`studioLogo`、`studioEmail`、`briefYear`、`featuredArtwork` 以及 6 个可拖拽排序的多选关系列表（`figureWorks`、`abstractWorks`、`landscapeWorks`、`otherWorks`、`featuredExhibitions`、`quotes`）在内，均在旧编辑页单语发布时出现与金句完全相同的静默带出草稿或静默覆盖（含顺序回滚）问题。**额外发现潜在实现陷阱**：现有 `src/lib/content/languages.ts` 中的 `sharedFields()`（`collect` 函数）未遍历 `field.type === 'tabs'`，对 `HomePage` 直接调用会返回空数组 `[]`，修复时必须同步补齐 `tabs` 遍历。
3. **其他集合核查与范围界定**：
   - 5 个 `bilingualCollection` 集合（`Artworks`、`Exhibitions`、`Articles`、`Publications`、`BiographyEvents`）使用 `localizeStatus: true` + `PublishPair`（含前端 `useSeenTime` 时间戳拦截与 `<SharedChanges>` 弹窗预览），**不走** `PublishMenu` / `publishOneLanguage` 路径；但源码核查确认其存在**两处较窄的次级缺口**（`GET /:id/languages` 与 `PATCH` 之间的 TOCTOU 窗口 / 直接 API 调用缺服务端校验，以及旧页直接点「保存草稿」可覆盖共用字段）。建议 **HIY-93 聚焦关闭 `Quotes` + `HomePage` 主问题**，将 `bilingualCollection` 服务端加锁加固作为可选后续项交总监裁决是否拆分，避免扩大改动面并与 PR #20/#24 强冲突。
   - 4 个 `immediate` 实体（`Media`、`TaxonomyTerms`、`AboutPage`、`SiteSettings`）无草稿与单语发布机制，明确排除在 HIY-93 范围外。
4. **推荐修复方案（方案 B，沿用既有已批准基线检查方向 + HIY-78 同一串行锁边界）**：
   - 为 `Quotes` 与 `HomePage` 的全部非 localized 存储共用字段生成轻量隐藏虚拟基线字段 `_sbase_<field>`（零数据库表结构变更、零迁移、对游客与 `locale=all` 不可见）；
   - 将 HIY-78 `publish-one-language.ts` 的单记录写锁（`holdWriteLock`）从仅覆盖 `publishSpecificLocale` **扩展到 `Quotes` / `HomePage` 的全部已认证 `update` 操作**（草稿保存、单语发布、双语发布；嵌套配对写 `isPairWrite` 豁免防死锁），确保 **「读取最新草稿基线 → 共用字段冲突校验 → 公开行/版本/关联写入 → 保留语种回写 → 独立只读连接 `verifyOnDisk` 核验」全程处于同一 HIY-78 串行锁边界内**；
   - 冲突时服务端在**零写入**状态下返回 HTTP 409（列出具体冲突的共用字段双语标签），前端保留用户全部本地输入与脏标记（兼容 HIY-92 单一持久提示条与 HIY-81 `keepingInFlightChanges` 语义）；
   - 扩展 `verifyPublishOnDisk` 同步核验 `quotes` / `home_page` 标量与外键列及 `home_page_rels` 顺序行。
5. **UI 与 Stitch 影响**：**不新增/修改任何 `/admin` 页面组件、布局、样式或交互弹窗，无需补 Stitch 设计稿**；仅需总监确认 1 条服务端 409 冲突提示的双语文案（新增「共用内容 / Shared content」主语，沿用既有 `refuseChanged` 句式）。

---

## 1. 金句（`Quotes`）问题精确根因与复现路径

### 1.1 `Quotes` 字段与发布架构定位

在 [`src/collections/Quotes.ts`](../src/collections/Quotes.ts#L65-L112) 中，`Quotes` 属于**单状态（`shared-status`）双语草稿集合**（`versions: { drafts: true, maxPerDoc: 50 }`，未开启 `localizeStatus`）：

| 字段名 | 类型 | 是否 localized | 数据表/列位置 | 当前是否有基线保护 |
| --- | --- | --- | --- | --- |
| `text` | `textarea` | 是 | `quotes_locales.text` / `_quotes_v_locales.version_text` | 有（`_orig_text`、`_other_text`、`_base_text`） |
| `author` | `text` | 是 | `quotes_locales.author` / `_quotes_v_locales.version_author` | 有（`_orig_author`、`_other_author`、`_base_author`） |
| `sourceArticle` | `relationship` (`articles`) | **否（共用）** | `quotes.source_article_id` / `_quotes_v.version_source_article_id` | **无** |
| `sourceUrl` | `text`（带 `validateSourceUrl`） | **否（共用）** | `quotes.source_url` / `_quotes_v.version_source_url` | **无** |

### 1.2 精确源码根因（四层断链）

1. **基线生成层缺口 — [`src/fields/language-pair.ts`](../src/fields/language-pair.ts#L40-L42) & [`L78-L98`](../src/fields/language-pair.ts#L78-L98)**：
   - `isPaired(field)` 仅匹配 `field.localized && textTypes.has(field.type)`；
   - `languagePairs()` 对非 localized 字段直接 `return [field]`（`L83`），**未生成任何隐藏基线字段**。因此表单状态中只有本地化字段的 `_orig_*` / `_base_*`，没有任何共用字段的打开时快照。
2. **前端单语发布载荷层缺口 — [`src/components/admin/PublishMenu.tsx`](../src/components/admin/PublishMenu.tsx#L58-L88) & [`src/components/admin/english-publish.ts`](../src/components/admin/english-publish.ts#L8-L30)**：
   - 点击「发布到英文」（`publishOne('en')`）时：
     - `L62` 调用 `englishOf(getData())` 仅扫描 `_other_*` 键（`english-publish.ts:L8-L14`），**完全忽略 `sourceUrl` / `sourceArticle`**；
     - 若表单未修改（`isModified === false`），跳过 `L66-L70` 的草稿保存，直接执行 `L71-L74`：`PATCH /api/quotes/:id?locale=en&publishSpecificLocale=en&fallback-locale=null`，请求体由 `englishPublishBody(opened, getData())` 生成，仅包含：
       ```json
       {
         "_orig_text": "English draft",
         "_other_text": "公开中文",
         "_base_text": "公开中文",
         "_orig_author": null,
         "_other_author": null,
         "_base_author": null,
         "_status": "published"
       }
       ```
       **既无共用字段值，也无共用字段基线**；
     - 若表单已修改（`isModified === true`，例如编辑 A 改了中文或英文文本但未动 `sourceUrl`），`L67` 先调用 `useForm().submit()` 提交**整张旧表单**到 `PATCH /api/quotes/:id?locale=zh&draft=true`——该请求携带旧的 `sourceUrl` / `sourceArticle` 值且无基线！
   - 点击「发布到简体中文」（`publishOne('zh')`，`PublishMenu.tsx:L59`）或「发布更改」（`publishAll`，`L51-L54`）时，同样调用 `useForm().submit()` 提交整张旧表单（携带陈旧的共用字段且无基线）。
3. **服务端冲突校验层缺口 — [`src/fields/language-pair.ts`](../src/fields/language-pair.ts#L125-L139)、[`L159-L185`](../src/fields/language-pair.ts#L159-L185)、[`L219-L239`](../src/fields/language-pair.ts#L219-L239)**：
   - `rememberPair`（`L125-L139`）仅收集 `_other_*`、`_base_*`、`_orig_*`；
   - Payload 在进入 `beforeChange` 前，会对请求体中**缺失的字段**从数据库最新草稿版本（`_quotes_v` where `latest = 1`）自动补全合并进 `data`；
   - `refusePairedPublication('shared-status')`（`L159-L185`）只对 `keepNewerMainLanguage`（遍历 `pairOriginals` 即本地化文本）和 `changedOtherLanguage`（遍历 `pairBaseline`）做冲突检测，**对 `data.sourceUrl` 和 `data.sourceArticle` 完全失明**；
   - 于是：
     - 当请求省略 `sourceUrl`（如未改表单点击「发布到英文」）时，Payload 合并进来的**他人最新草稿 `sourceUrl`** 直接通过 `beforeChange` 并写入公开表 `quotes.source_url`！
     - 当请求携带旧表单 `sourceUrl`（如已改表单点击「发布到英文」Step 1、点击「发布到简体中文」或「发布更改」）时，旧表单中的陈旧 `sourceUrl` 直接覆盖他人刚改过的草稿或公开值！
4. **单语发布回写与读回校验层缺口 — [`src/lib/payload/publish-one-language.ts`](../src/lib/payload/publish-one-language.ts#L100)、[`L130`](../src/lib/payload/publish-one-language.ts#L130)、[`L147-L155`](../src/lib/payload/publish-one-language.ts#L147-L155)、[`L239-L296`](../src/lib/payload/publish-one-language.ts#L239-L296)**：
   - `Quotes.ts:L65` 注册 `publishOneLanguage({ collection: 'quotes' }, ['text', 'author'])`；
   - `afterChange`（`L150-L155`）仅把 `paths`（`['text', 'author']`）的保留语种恢复为 `keptPublicValue(before, path)`，不处理也不校验共用字段；
   - `verifyPublishOnDisk`（`L239-L296`）同样仅校验 `_status` 与 `paths` 对应的本地化列，不校验 `source_url` / `source_article_id`；
   - **更关键的锁边界缺口**：`beforeOperation`（`L100`）目前仅当 `Boolean(publishSpecificLocale)` 时才调用 `holdWriteLock`。普通草稿保存（`draft=true`）与双语发布（无 `publishSpecificLocale`）不拿同一把锁，存在与单语发布并发交错的竞态窗口（详见第 3.2 节）。

### 1.3 端到端数据流与两条复现路径

```mermaid
sequenceDiagram
  participant A as 编辑 A（旧编辑页）
  participant B as 编辑 B（另一会话）
  participant API as Payload API & Hooks
  participant DB as SQLite（quotes / _quotes_v）

  Note over DB: 初始公开: zh="公开中文", en="Public EN", sourceUrl="https://pub.example"<br/>初始草稿: en="EN draft", sourceUrl="https://pub.example"
  A->>DB: 打开 /admin/collections/quotes/1?locale=zh（表单持有 sourceUrl="https://pub.example"）
  B->>API: PATCH /api/quotes/1?locale=zh&draft=true { sourceUrl: "https://draft-leak.example" }
  API->>DB: 写入 _quotes_v（latest=1: source_url="https://draft-leak.example"）
  Note over A: 链路 A（isModified=false）: A 点击「发布到英文」(#publish-en)
  A->>API: PATCH /api/quotes/1?locale=en&publishSpecificLocale=en<br/>body={ _orig_text, _other_text, _base_text, _status:"published" }（无 sourceUrl 与基线）
  API->>DB: Payload 合并 latest 草稿 -> data.sourceUrl = "https://draft-leak.example"
  API->>API: refusePairedPublication 仅检查 text/author -> 放行！
  API->>DB: 写入 quotes.source_url = "https://draft-leak.example"（公开行被污染！）
  API->>DB: publishOneLanguage.afterChange 仅恢复 quotes_locales(zh) -> 放行！
  API-->>A: HTTP 200 OK（前台双语页面均静默暴露 B 的未审核草稿链接）
```

| 复现路径 | 触发前置条件 | 编辑 A 动作 | 当前错误结果 | 期望结果 |
| --- | --- | --- | --- | --- |
| **路径 Q-1（草稿泄漏）** | B 刚保存 `sourceUrl = U2`（或 `sourceArticle = A2`）为**草稿**（公开仍为 `U1`） | A 在旧页未改表单，点「发布到英文」 | HTTP 200，**`U2` / `A2` 被静默公开到线上** | HTTP 409 拒绝发布（指出 `外部出处`/`出处文章` 已被他人修改），线上仍为 `U1`，B 草稿不受损 |
| **路径 Q-2（中文已改 + 发布英文导致覆写或泄漏）** | B 刚保存 `sourceUrl = U2`（草稿或公开） | A 在旧页只改中文 `text`（未改 `sourceUrl`），点「发布到英文」 | Step 1 提交整张旧表单，**旧 `U1` 静默覆盖 B 的 `U2` 并在 Step 2 上线** | Step 1 保留 B 的 `U2` 仅存 A 的中文草稿；Step 2 检测 A 点击前基线 `U1 !== U2` 返 **409 + HIY-92 `partial-conflict` 提示**，不公开 |
| **路径 Q-3（旧页单语发中文 / 双语发布覆写）** | B 刚修改 `sourceUrl = U2`（草稿或公开） | A 在旧页点「发布到简体中文」或「发布更改」 | HTTP 200，**旧 `U1` 静默覆盖 B 的 `U2` 并上线** | HTTP 409 拒绝，保留 A 本地输入（`setModified(true)`），数据库零写入 |
| **路径 Q-4（并发修改同一共用字段草稿）** | B 刚修改 `sourceUrl = U2` | A 在旧页将 `sourceUrl` 改为 `U3`，点「保存草稿」或发布 | HTTP 200，**静默覆盖 B 的 `U2` 为 `U3`** | HTTP 409 拒绝并指出 `外部出处` 冲突，保留 A 输入 `U3` 不丢失 |

---

## 2. 首页（`HomePage` Global）及其他集合全面排查

### 2.1 `HomePage` Global 逐项核查（结论：**100% 同源受影响**）

核查 [`src/globals/home.ts`](../src/globals/home.ts#L32-L161)、[`src/globals/home-versions.ts`](../src/globals/home-versions.ts#L1-L68)、[`src/globals/home-locks.ts`](../src/globals/home-locks.ts#L1-L32)：

- **发布与钩子链路与 `Quotes` 完全同构**：
  - UI 组件：`PublishButton: '/components/admin/PublishMenu#PublishMenu'`（`home.ts:L61`）；
  - `beforeOperation`：`[guardManagedOperations('homePage'), blockDirectRestore, rememberPair, oneLanguage.beforeOperation]`（`home.ts:L48`）；
  - `beforeValidate`：`[releaseLockOnError(protectLockedHomeItems)]`（`home.ts:L49`）；
  - `beforeChange`：`[releaseLockOnError(refusePairedPublication('shared-status')), releaseLockOnError(checkPairedLanguage('shared-status')), releaseLockOnError(keepHomePublished)]`（`home.ts:L50-L54`）；
  - `afterChange`：`[oneLanguage.afterChange, savePairedLanguage('shared-status'), oneLanguage.releaseLock]`（`home.ts:L57`）；
  - `oneLanguage = publishOneLanguage({ global: 'homePage' })`（`home.ts:L40`），仅恢复唯一的 localized 字段 `introduction`（`home.ts:L90-L93`）。

- **`HomePage` 全部 11 个非 localized 共用字段逐项核查清单**：

| # | 所属 Tab | 字段名 | 中文/英文标签 | 字段类型与存储位置 | 旧页单语发布是否会带出他人草稿 / 覆盖他人改动？ | `home-locks.ts` 能否拦截？ |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 首屏 Opening | `featuredArtwork` | 首屏代表作 / Featured Artwork | `relationship` (`artworks`, 单选) → `home_page.featured_artwork_id` | **是（均必现）** | 仅防无权查看的未公开条目被删除；**不防**可见条目替换/草稿带出 |
| 2 | 首屏 Opening | `briefYear` | 简介年份 / Brief year | `text` → `home_page.brief_year` | **是（均必现）** | 否（不在 `homeRelationships` 中） |
| 3 | 作品 Works | `figureWorks` | 人物 / Figures | `relationship` (`artworks`, `hasMany`, `isSortable`) → `home_page_rels` | **是（增删与拖拽排序均必现）** | 同 #1；**完全不防排序回滚或可见项变更** |
| 4 | 作品 Works | `abstractWorks` | 抽象 / Abstract | `relationship` (`artworks`, `hasMany`, `isSortable`) → `home_page_rels` | **是（增删与拖拽排序均必现）** | 同 #3 |
| 5 | 作品 Works | `landscapeWorks` | 风景 / Landscapes | `relationship` (`artworks`, `hasMany`, `isSortable`) → `home_page_rels` | **是（增删与拖拽排序均必现）** | 同 #3 |
| 6 | 作品 Works | `otherWorks` | 其他题材 / Other Genres | `relationship` (`artworks`, `hasMany`, `isSortable`) → `home_page_rels` | **是（增删与拖拽排序均必现）** | 同 #3 |
| 7 | 作品 Works | `featuredPortrait` | 肖像 / Featured Portrait | `upload` (`media`, 单选) → `home_page.featured_portrait_id` | **是（均必现）** | 否（不在 `homeRelationships` 中） |
| 8 | 展览 Exhibitions | `featuredExhibitions` | 精选展览 / Featured Exhibitions | `relationship` (`exhibitions`, `hasMany`, `isSortable`) → `home_page_rels` | **是（增删与拖拽排序均必现）** | 同 #3 |
| 9 | 文献 Literature | `quotes` | 金句 / Quotes | `relationship` (`quotes`, `hasMany`, `isSortable`) → `home_page_rels` | **是（增删与拖拽排序均必现）** | 同 #3 |
| 10 | 工作室 Studio | `studioLogo` | 工作室标志 / Studio Logo | `upload` (`media`, 单选) → `home_page.studio_logo_id` | **是（均必现）** | 否（不在 `homeRelationships` 中） |
| 11 | 工作室 Studio | `studioEmail` | 工作室邮箱 / Studio Email | `email` → `home_page.studio_email` | **是（均必现）** | 否（不在 `homeRelationships` 中） |

> [!IMPORTANT]
> **额外发现 1（关键实现陷阱 — `tabs` 遍历缺失）**：
> [`src/lib/content/languages.ts`](../src/lib/content/languages.ts#L74-L85) 中的 `collect()` 仅检查 `'fields' in field`，**未处理 `field.type === 'tabs'`**（Payload 的 `tabs` 字段子结构在 `field.tabs[].fields` 而非 `field.fields`）。`HomePage` 全部字段均包裹在顶级 `tabs` 内（`src/globals/home.ts:L74-L160`），因此直接调用 `sharedFields(HomePage.fields)` 会静默返回 `[]`！修复 HIY-93 时必须同步修补 `collect()` 的 `tabs` 遍历（并跳过 `virtual: true`），且需以单元测试覆盖。

> [!NOTE]
> **额外发现 2（PR #31 新字段前瞻兼容）**：
> 在途 PR #31（`HIY-106`，`hiyenwong/hiy-106-site-footer`）将在 `HomePage` 的 Studio Tab 下新增 2 个非 localized 共用字段：`studioWechatId`（`text`）与 `studioWechatQr`（`upload` → `media`）。只要 HIY-93 采用**动态遍历字段 Schema 生成 `_sbase_*`**（不硬编码字段名），PR #31 合入后新字段将自动获得同等冲突保护。

> [!NOTE]
> **额外发现 3（`home-versions.ts` 与跨 Tab 既有草稿边界说明）**：
> - `home-versions.ts` 的 `keepHomePublished`（`L22-L27`）仅禁止撤回首页，`blockDirectRestore`（`L31-L33`）禁止原生直接恢复上线，`restoreHomeAsDraft`（`L36-L67`）已使用 `withSerializedWrite('global:homePage')`（与 HIY-78 同锁键）。
> - **跨 Tab 可见性区分**：
>   - **场景 X（旧页打开后他人并发改共用字段）**：如 A 在首屏 Tab 编辑 `introduction`，打开后 B 在工作室 Tab 改了 `studioEmail` 或 `studioLogo` → **方案 B 100% 拦截返 409**。
>   - **场景 Y（A 打开首页前，库中早已存在未发布共用字段草稿）**：B 先保存了 `studioEmail` 草稿，随后 A 才打开首页，此时表单加载时 `_sbase_studioEmail` 已等于该草稿值。按既有基线语义，A 看到的页面即包含该草稿（与 `Quotes` 既有行为一致）；但由于 `HomePage` 分 5 个 Tab，若总监未来希望在发布前对「其他 Tab 存在未公开共用字段草稿」做额外显式提醒，属于 `/admin` UI 增强，可另立 UX 需求，不在 HIY-93 内擅自改 UI。

---

### 2.2 其他集合与 Global 全面排查（`bilingualCollection` 与 `immediate` 实体）

核查 [`src/payload.config.ts`](../src/payload.config.ts#L64-L65) 注册的全部集合与 Global：

| 分类 | 实体清单 | 发布机制 | 当前共用字段保护现状 | 排查发现与残余缺口 | HIY-93 归属 |
| --- | --- | --- | --- | --- | --- |
| **A. 单状态双语草稿（`shared-status`）** | **`Quotes`**、**`HomePage`** | `PublishMenu` + `publishOneLanguage` + `refusePairedPublication('shared-status')` | **无任何共用字段基线/冲突保护**（无 `useSeenTime`、无 `_sbase_*`、无 `SharedChanges`） | **主缺陷所在地**：旧页单语/双语发布必现静默带出草稿或覆盖他人改动 | **必须纳入 HIY-93（核心范围）** |
| **B. 分语种状态双语草稿（`bilingualCollection` / `language-drafts`）** | `Artworks`、`Exhibitions`、`Articles`、`Publications`、`BiographyEvents`（全部 5 个均 `isPaired: true`） | `versions.drafts.localizeStatus: true` + `PublishPair` + `src/fields/languages.ts` | 1. 正常 UI 发布由 `PublishPair.tsx:L89,L172` 调用 `useSeenTime`（`GET /:id/languages` 的 `updatedAt`）拦截陈旧页并弹 `PublishChangedNotice`；<br>2. 确认窗展示 `<SharedChanges>` 明确列出将同步公开的共用字段；<br>3. 下线单语时 `prepareLanguageChange`（`languages.ts:L190-L196`）已保留公开行共用字段 | 存在 3 处较窄次级缺口：<br>**Gap B-1（TOCTOU 与直调 API）**：`PublishPair` 仅做客户端时间戳预检，`PATCH /:id?publishSpecificLocale=...` 服务端（`languages.ts`）既无基线校验也未接入 `serialized-write` 锁，极窄并发窗口或直调 REST API 仍可带出他人刚改共用字段；<br>**Gap B-2（旧页直点「保存草稿」）**：不走 `PublishPair.isCurrent`，`refusePairedPublication('language-drafts')` 仅保护本地化字段，旧页直接存草稿可覆盖共用字段（正常编辑依赖 Payload 文档锁缓解）；<br>**Gap B-3**：`PublishLanguage.tsx`（`isPaired: false` 分支）无 `useSeenTime`，目前 0 个集合启用该分支 | **建议排除出 HIY-93（另建独立加固单）**；原因见下方说明 |
| **C. 即时生效无草稿（`immediate`）** | `Media`、`TaxonomyTerms`、`AboutPage`、`SiteSettings` | `SaveAtOnce` + `refusePairedPublication('immediate')` | 无草稿版本，无「单语发布」功能，保存即双语生效 | 无单语发布错发/带出草稿问题（通用并发覆盖属全局乐观锁议题，非 HIY-93） | **明确排除** |
| **D. 系统/内部集合** | `Users`、`TranslationReviews` | 非双语内容 | — | 不适用 | **明确排除** |

**为何建议将 `bilingualCollection` 的 Gap B-1 / B-2 拆为独立后续单而非塞入 HIY-93**：
1. 正常后台 UI 操作下，`bilingualCollection` 已有 `useSeenTime` + `PublishChangedNotice` + `<SharedChanges>` 三重保护，**不会复现** HIY-93 报告的「后台旧页直接点单语发布必现带出/覆盖共用字段」缺陷；
2. 保持 HIY-93 聚焦 `Quotes` + `HomePage` 可做到**零触碰** `src/collections/bilingual.ts`、`src/fields/languages.ts`、`src/components/admin/PublishPair.tsx`，彻底避开与队列中 PR #20（HIY-63）和 PR #24（HIY-81）在 `bilingual.ts` 上的高频合并冲突；
3. 若总监要求连同 Gap B-1 / B-2 一次闭环，本文第 3 节设计的 `_sbase_*` 机制是通用的，只需后续给 `bilingualCollection` 开启 `trackShared: true` 并在 `PublishPair` 传回 `_sbase_*` 即可平滑复用，无架构返工。

---

## 3. 基于 HIY-78 同一串行边界的修复方案设计

### 3.1 方案对比

| 维度 | 方案 A：单语发布强制保留线上共用字段（忽略/回填草稿共用字段） | **方案 B（推荐）：字段级共用字段基线 `_sbase_*` + HIY-78 同一串行锁内服务端 409 校验** | 方案 C：整条记录 `updatedAt` / `version.id` 粗粒度乐观锁 |
| --- | --- | --- | --- |
| 阻断旧页单语发布带出他人草稿 | 仅覆盖已发布记录的单语发布；**首次发布或下线后再发时无旧公开值可回填，仍可能泄漏或清空** | **100% 阻断**（首次发布、已发布再发、下线后重发、单语/双语全覆盖） | 可阻断 |
| 阻断旧页覆盖他人刚改共用字段（发中文/双语/草稿） | **否**（`publishAll` / `publishOne('zh')` / `Save Draft` 仍静默覆盖） | **100% 阻断**（草稿保存保留他人未改字段、同字段冲突返 409、发布任何变化返 409） | 可阻断 |
| 支持编辑**有意**修改共用字段并执行单语发布 | **破坏**（如首页中文简介未写完，编辑改了 `studioEmail` 或金句 `sourceUrl` 后只发英文，改动会被静默丢弃！） | **完全支持**（A 在本页有意改 `sourceUrl`/`studioEmail` 且他人未并发改时正常发布上线） | 支持 |
| 双语互不串扰（B 改英文草稿，A 只发中文） | 支持 | **完全支持**（按字段级比对，B 改英文 `text` 不影响 A 单语发中文；兼容既有 `main-language-overwrite.test.ts` 全部用例） | **破坏**（B 改英文草稿会刷新 `updatedAt`，导致 A 单语发中文被误拒 409！） |
| 409 精确指出冲突字段名（兼容 HIY-92） | 不适用 | **支持**（精确列出如 `外部出处`、`肖像`、`金句` 等双语字段标签） | **不支持**（只能泛泛报「整条记录已变更」） |
| 与 `HomePage` 多选关系表 `home_page_rels` 兼容性 | 差（`afterChange` 回写旧多选关系需重写关联表且绕过跨字段校验） | **极佳**（`beforeChange` 校验拒绝即零写入，不触碰任何公开行与关联表） | 较好 |
| 与既有评审决议一致性 | 否 | **一致**（`docs/backend-defect-batch-report.md:L17` 已记录基线检查方案 B 获总监方向批准） | 否 |

**结论：采用方案 B。**

---

### 3.2 核心硬约束：与 HIY-78 共用同一串行锁边界（检查与写入绝不分离）

> **口径声明（沿用 HIY-78 实事求是口径）**：SQLite `sqliteAdapter` 的 `defaultBeginTransaction` 仍返回 `null`（不改依赖、不启全局 `transactionOptions`）。HIY-93 复用的是 HIY-78 [`src/lib/payload/serialized-write.ts`](../src/lib/payload/serialized-write.ts) 建立的**单进程应用层每记录 FIFO 互斥写锁（`holdWriteLock` / `withSerializedWrite`）+ 失败驱逐换新 + 提交后独立只读连接 `verifyOnDisk` 核验**；不在报告中夸大为跨语句数据库 ACID 事务。

#### 关键并发漏洞修复：扩大 `holdWriteLock` 覆盖范围至全部 `update`
排查 [`src/lib/payload/publish-one-language.ts`](../src/lib/payload/publish-one-language.ts#L100) 发现：当前 `oneLanguage.beforeOperation` 在 `L100` 写了：
```ts
if (operation !== 'update' || !publishSpecificLocale || id === undefined) return args
```
这会导致：**若请求 1 正在持锁执行「单语发布」，请求 2（普通草稿保存 `draft=true` 或双语发布 `publishAll`）不会等待该锁**，从而在请求 1 的 `beforeChange` 基线检查通过之后、公开行/版本写入之前插队改写 `_quotes_v` / `_home_page_v`！

**修复设计**：
1. 在 `publishOneLanguage(target)` 的 `beforeOperation` 中，对**所有已认证（或 `overrideAccess === true`）的 `update` 操作**（且集合有合法数字 `id`、且 **`!req.context.isPairWrite`**）统一获取每记录写锁 `holdWriteLock(req, lockTarget)`（锁键仍为 `collection:quotes:<id>` / `global:homePage`，与 `discard-draft.ts`、`bulk-unpublish.ts`、`home-versions.ts` 完全一致！）：
   - 仅当 `Boolean(publishSpecificLocale)` 时额外读取并保存 `req.context.publicBefore` 与 `req.context.pairPublicBefore`；
   - **防死锁关键守卫**：`savePairedText`（`language-pair.ts:L394`）使用 `nestedPairRequest(req, { isPairWrite: true })` 触发嵌套 `payload.update`，该嵌套请求拥有全新的 `nested.context`（不携带外层的 `hiy78WriteLock`）。`beforeOperation` 必须显式检查 `if (req.context.isPairWrite) return args`，直接跳过重复加锁（因为外层请求已持有同一把锁），`releaseLock` 也显式检查 `if (args.req.context.isPairWrite) return args.doc`（避免误释外层锁）。
2. **全链路持锁时序（检查与写入严格串行）**：
   ```
   [guardManagedOperations (HIY-48 403 门禁，锁外执行，零锁泄漏)]
         │
         ▼
   [rememberPair (解析 _other_*, _base_*, _orig_*, _sbase_*)]
         │
         ▼
   ══════ holdWriteLock(req, collection:quotes:<id> | global:homePage) ══════
         │
         ├─ 1. (若 publishSpecificLocale) 读取公开行 publicBefore
         ├─ 2. Payload 读取 originalDoc / 最新草稿版本（锁内读取，绝无并发插队！）
         ├─ 3. beforeValidate: protectLockedHomeItems（409 即刻释锁）
         ├─ 4. 字段级 validate（全量包裹 releaseLockOnValidationFailure，400 即刻释锁）
         ├─ 5. beforeChange: refusePairedPublication('shared-status')
         │        ├─ 读取最新草稿 saved（锁内读取，与写入同锁边界！）
         │        ├─ 校验本地化字段基线（keepNewerMainLanguage + changedOtherLanguage）
         │        └─ 校验共用字段基线（keepNewerSharedFields）
         │            └─ 冲突 → 抛 APIError(409) → releaseLockOnError 立即释锁（零写入、不驱逐连接！）
         ├─ 6. Payload 写入公开行 / 版本行 / home_page_rels
         ├─ 7. afterChange[0]: oneLanguage.afterChange
         │        └─ 恢复保留语种 + 修正已发布版本 + sweepStaleLatest + verifyPublishOnDisk（含共用字段核验！）
         ├─ 8. afterChange[1]: savePairedLanguage('shared-status')
         │        └─ 写配对语种 + verifyPairedWrite + 刷新响应中的 _orig_* / _base_* / _sbase_*
         │
   ══════ afterChange[2]: oneLanguage.releaseLock（或 afterErrorHook / releaseLockOnError）释放锁 ══════
   ```
3. **锁泄漏防线核对**：
   - `Quotes`：`guardManagedOperations` 在锁前；`validateSourceUrl` 补齐 `releaseLockOnValidationFailure` 包裹；所有 `beforeChange` 均已由 `releaseLockOnError` 包裹；`afterErrorHook` 兜底所有 Payload 内部异常；
   - `HomePage`：`guardManagedOperations` 在锁前；`protectLockedHomeItems` 与所有 `beforeChange` 均已由 `releaseLockOnError` 包裹；所有关系/上传/邮箱校验已由 `releaseLockOnValidationFailure` 包裹；建议对 `briefYear` / `introduction` 也补充轻量包裹（防止非字符串直调 API 触发默认文本校验失败走 90s 看门狗）；90s 看门狗继续作为极端兜底。
   - **重要**：409 冲突属于 `APIError` 且 `status === 409`（`400 <= status < 500`），[`isDatabaseOrUnknownError`](../src/lib/payload/serialized-write.ts#L104-L108) 返回 `false`，因此**业务 409 冲突绝不会误触发 `evictSqliteClient` 无谓重连**。

---

### 3.3 详细模块设计（逐文件变更清单）

1. **[`src/fields/pair-name.ts`](../src/fields/pair-name.ts)**
   - 新增前缀与命名函数：`sharedBaselinePrefix = '_sbase_'`、`sharedBaselineName = (name: string) => \`${sharedBaselinePrefix}${name}\``。
   - 与 `_orig_*`（中文原文基线）和 `_base_*`（英文译文基线）严格分离，语义零歧义。

2. **[`src/lib/content/languages.ts`](../src/lib/content/languages.ts)**
   - 修复 `collect()`（`L74-L85`）：新增 `field.type === 'tabs'` 分支，递归遍历 `field.tabs[].fields`（同时支持命名 tab 与无名 tab），并跳过 `virtual: true` 字段；
   - 导出 `plainValue`（原内部函数 `plain`，`L111-L116`）：统一将 `null`/`undefined`/`''`/`[]` 归一化为 `null`，将 `{ id: number }` 归一化为 `id`，严格保留数组顺序（`[1, 2] !== [2, 1]`）。

3. **[`src/fields/language-pair.ts`](../src/fields/language-pair.ts)**
   - **`languagePairs(fields, options?: { trackShared?: boolean })`**：
     - 当 `options?.trackShared === true`（在 `Quotes.ts` 与 `home.ts` 开启）时，对每一个非 localized、非 `ui`、非 `hidden`、非 `virtual`、非 `readOnly`、非系统保留（`_` 开头、`id`/`createdAt`/`updatedAt`）的存储字段（以及非退役 `NoField` 字段，提前兼容 PR #20），在其同级追加隐藏虚拟 JSON 字段 `_sbase_<name>`：
       ```ts
       {
         name: sharedBaselineName(field.name),
         type: 'json',
         virtual: true,
         hooks: {
           afterRead: [({ req, siblingData }) =>
             (!req.user || req.locale === 'all' || req.context.isPairRead
               ? null
               : plainValue((siblingData as Doc | undefined)?.[field.name]))],
         },
         admin: {
           hidden: true, disableListColumn: true, disableListFilter: true, disableBulkEdit: true,
           components: { Diff: '/components/admin/HiddenDiff#HiddenDiff' },
         },
       }
       ```
     - **零 SQL 迁移**（`virtual: true` 不建列）；**游客零暴露**（`!req.user` 返回 `null`）；**零体积膨胀**（关系/上传字段仅存数字 ID 或数字 ID 数组，不存整对象）。
   - **`rememberPair`（`L125-L139`）**：
     - 解析 `sharedBaselines = submittedPair(data, '', sharedBaselinePrefix)` 存入 `req.context.pairSharedBaselines`；
     - 解析提交值 `pairSharedSubmitted = Object.fromEntries(Object.keys(sharedBaselines).map((path) => [path, readPath(data, path)]))` 存入 `req.context.pairSharedSubmitted`（注意：若请求体省略某共用字段，例如「发布到英文」Step 2，其值为 `undefined`；若表单显式清空为 `null` / `''` / `[]`，其值非 `undefined`）。
   - **`keepNewerSharedFields(args, isPublishing, saved)`（在 `refusePairedPublication` 内调用，复用同一次 `readLanguage` 查询，零额外 DB 读）**：
     - 无 `pairSharedBaselines`（如自动化脚本、迁移或未携带表单基线的旧测试直调 API）或 `req.locale === 'all'` 或 `req.context.isPairWrite` 时直接透传，保持向后兼容；
     - 遍历每个 `path`：
       - `baseline = sharedBaselines[path]`，`sent = sharedSubmitted[path]`，`now = readPath(saved, path)`；
       - `isUntouched = sent === undefined || sameValue(baseline, sent)`；
       - **草稿保存（`!isPublishing`）**：
         - `isUntouched` → **保留库中他人更新的 `now`**（`writePath(result, path, now ?? null)`），绝不拿旧表单值覆盖他人改动；
         - `!isUntouched`（本页确实修改了该共用字段）→ 若 `!sameValue(now, baseline) && !sameValue(now, sent)`，记入 `sharedClashes` 返 **409**（双人同时修改同一共用字段）；否则写入本页新值 `sent`。
       - **发布（`isPublishing === true`，覆盖单语发英文、单语发中文、双语发布）**：
         - 若 `!sameValue(now, baseline) && (sent === undefined || !sameValue(now, sent))` → 记入 `sharedClashes` 返 **409**（他人改过该共用字段，无论对方存的是草稿还是已发布，且无论本页是否改过该字段，一律禁止发布！）；
         - 否则安全放行（本页有意修改且他人未改，或双方值一致）。
   - **`refuseChanged`（`L190-L199`）**：
     - 在现有 `'zh'` / `'en'` 条目之外支持 `'shared'` 分类，按双语字段标签（`plainLabel`）拼出清晰可读的 409 错误信息（具体文案见第 3.5 节待总监确认项）。若同时存在中文/英文与共用字段冲突，一次 409 合并报告，避免反复碰壁。
   - **`savePairedLanguage`（`L487-L500`）**：
     - 在响应文档 `answer` 中回写每个被追踪共用字段的最新已保存值及其新基线 `_sbase_<field> = plainValue(readPath(saved, path))`，确保同页连续保存/发布两次（`save-twice` 场景）不会触发假 409，同时在草稿保存保留了他人改动时将最新值同步回表单。

4. **[`src/components/admin/english-publish.ts`](../src/components/admin/english-publish.ts) & [`src/components/admin/PublishMenu.tsx`](../src/components/admin/PublishMenu.tsx)**
   - 在 `english-publish.ts` 新增 `sharedValuesOf(data)`：动态遍历 `data`（含 group）中所有 `_sbase_*` 键，读取对应共用字段在**点击瞬间表单中的当前值**（经 `plainValue` 归一化）。
   - 在 `PublishMenu.tsx:L62`（**紧邻 `const opened = englishOf(getData())`，严居 Step 1 `submit()` 之前！**）捕获：
     ```ts
     const opened = englishOf(getData())
     const sharedAtClick = sharedValuesOf(getData())
     ```
   - 传给 `englishPublishBody(opened, getData(), sharedAtClick)`，在 Step 2（`publishSpecificLocale=en`）请求体中写入 `_sbase_<field>: sharedAtClick[path]`（**不写入明文共用字段**，仅携带基线）：
     - 若编辑 A 未改共用字段（旧值 `U1`）且他人改了 `U2`：
       - 未改表单（跳过 Step 1）→ Step 2 发 `_sbase_sourceUrl: U1` → 服务端对比 DB `U2 !== U1` → **409 拒绝**；
       - 改了中文文本（走 Step 1）→ Step 1 保留 DB 的 `U2` 仅存中文草稿（200）→ Step 2 发点击前捕获的 `_sbase_sourceUrl: U1` → 服务端对比 DB `U2 !== U1` → **409 拒绝，触发 HIY-92 `partial-conflict` 提示条**；
     - 若编辑 A 有意改了共用字段 `U1 → U_A` 且他人未改：
       - Step 1 校验 `_sbase_sourceUrl: U1 === DB(U1)` 通过并写入草稿 `U_A` → Step 2 发 `sharedAtClick` 中的 `_sbase_sourceUrl: U_A === DB(U_A)` → **200 正常发布英文与 `U_A`**！
     - 若编辑 A 有意改了 `U1 → U_A` 且他人也改了 `U2`：
       - Step 1 直接检测冲突返 **409**，草稿与公开行均零写入，保留 A 本地编辑！

5. **[`src/lib/payload/publish-one-language.ts`](../src/lib/payload/publish-one-language.ts)**
   - 按 3.2 节扩展 `beforeOperation` 的 `holdWriteLock` 覆盖所有非 `isPairWrite` 的已认证 `update`；
   - 扩展 `verifyPublishOnDisk`（`L239-L296`）：除既有的 `_status`、双语本地化列与 `latest=1` 唯一性外，增加对已发布共用字段的独立只读连接落盘核验：
     - 标量/单选外键列（由 Schema 动态推导列名，如 `quotes.source_url`、`quotes.source_article_id`、`home_page.brief_year`、`home_page.studio_email`、`home_page.featured_artwork_id`、`home_page.featured_portrait_id`、`home_page.studio_logo_id`）；
     - `HomePage` 多选有序关系表 `home_page_rels`（按 `path` 与 `ORDER BY "order" ASC` 读取 ID 列表并与发布后期望值比对，确保顺序也真实落盘）。

6. **[`src/collections/Quotes.ts`](../src/collections/Quotes.ts)、[`src/globals/home.ts`](../src/globals/home.ts)、[`src/payload-types.ts`](../src/payload-types.ts)**
   - `Quotes.ts`：`languagePairs([...], { trackShared: true })`，`validateSourceUrl` 补 `releaseLockOnValidationFailure`；
   - `home.ts`：`languagePairs([...], { trackShared: true })`；
   - `payload-types.ts`：执行 `pnpm generate:types` 更新可选虚拟字段类型声明。

---

### 3.4 与既有机制的交互验证

| 关联特性 / PR | 交互点 | 详细评估与保障措施 |
| --- | --- | --- |
| **HIY-48（PR #21 权限隔离）** | `guardManagedOperations` + `protectLockedHomeItems` | 1. `guardManagedOperations` 仍严居 `oneLanguage.beforeOperation` 之前，未分配编辑/匿名用户 403 拒于锁外，零锁获取/零泄漏；<br>2. `protectLockedHomeItems` 在 `beforeValidate`（先于 `beforeChange` 的共用字段基线校验）运行且已包裹 `releaseLockOnError`，丢弃无权查看项仍先返 409 并立即释锁；<br>3. 共用字段 409 仅输出字段标签（如 `首屏代表作` / `Featured Artwork`），**绝不泄露未公开目标记录标题**，完全满足 HIY-48 隐私脱敏约束。 |
| **HIY-81（PR #24 `keeping-changes` 在途合并）** | `SaveDraftKeepingChanges` (`overrideLocalChanges: false`) + `useRetrySubmit` | 1. 200 草稿保存时：若 A 未改 `sourceUrl` 且 B 改了 `U2`，服务端返回 `sourceUrl: U2, _sbase_sourceUrl: U2`，因 A 未在途修改 `sourceUrl`，`overrideLocalChanges: false` 干净接受 `U2` 与新基线，同时保留 A 在途键入的富文本/引文；若 A 正在途修改 `sourceUrl`，`overrideLocalChanges: false` 保留 A 在途输入并更新 `_sbase_sourceUrl`，下次保存仍与库一致；<br>2. 409 冲突时：`useRetrySubmit` 在外层捕获失败并 `setModified(true)`，不覆盖表单值，A 本地输入与在途改动 100% 保留。 |
| **HIY-92（PR #25 英文发布聚合提示）** | `PublishMenu` + `LanguagePair` `[data-operation-notice]` | 1. 未改表单触发 Step 2 409 → `kind: 'error'`，显示「发布失败」+ 服务端共用字段冲突详情；<br>2. 改了中文后触发 Step 1 存草稿成功 + Step 2 409 → `kind: 'partial-conflict'`，显示已批准的双语部分完成警告 + 服务端共用字段冲突详情，零全局 toast 干扰，表单输入完整保留；<br>3. Step 1 即触发 409（如双人改同一共用字段）→ `submit()` 失败直接返回，`draftSaved` 为 `false`，绝不误报草稿已保存。 |
| **HIY-78（PR #32 互斥/驱逐/读回）** | `serialized-write.ts` | 1. 基线检查与发布共用同一 `holdWriteLock` 锁键；<br>2. 409 属于 4xx `APIError`，不触发 `evictSqliteClient`；<br>3. `verifyPublishOnDisk` 增补共用字段标量列与 `home_page_rels` 顺序核验，写丢仍 fail-closed 告警 `HIY78_READBACK_MISMATCH`。 |

---

### 3.5 前端 UI / 交互文案变更核查（总监确认清单）

- **是否触碰 `/admin` UI 布局、组件结构或样式**：**否**。`PublishMenu.tsx` 仅改动内部请求体组装逻辑；`LanguagePair.tsx` 零改动；无新增按钮、弹窗、表单控件或 CSS。
- **是否需要补 Stitch 设计稿**：**不需要**。
- **需 YYH网站总监 确认的 2 项小决策**：
  1. **服务端 409 共用字段冲突双语文案**（[`src/fields/language-pair.ts:L190-L199`](../src/fields/language-pair.ts#L190-L199) `refuseChanged` 新增 `shared` 分句，沿用既有已审定句式）：
     - 建议中文：`共用内容在你打开页面之后被别人改过（外部出处）。这次没有保存任何内容，请刷新页面查看后，再重新修改。`
     - 建议英文：`Shared content was changed by someone else after you opened this page (Source URL). Reload to see it, then make your change again. Nothing was saved.`
     - （备选微调：若 `isPublishing` 时希望末尾说「这次没有发布任何内容 / Nothing was published.」以在 Step 2 英文单语发布 409 场景下与「中文草稿已保存」的 HIY-92 外层提示语义更贴合，可同步一并调整，请总监拍板选用统一文案还是区分保存/发布后缀。）
  2. **范围确认**：是否批准 **HIY-93 聚焦 `Quotes` + `HomePage`**（全部 2 + 11 个共用字段，以及未来自动继承的 PR #31 新字段），并将 `bilingualCollection` 的次级 Gap B-1 / B-2（TOCTOU 窗口与旧页直点保存草稿）另立低优先级后续单，以免与 PR #20 / PR #24 在 `bilingual.ts` 产生不必要冲突？

---

## 4. 验证与验收计划

### 4.1 精确回归与复现验证矩阵（覆盖金句 `Quotes` + 首页 `HomePage`）

#### A. 单元测试（`tests/unit/languages.test.ts` & `tests/unit/english-publish.test.ts`）
| 编号 | 用例目标 | 关键断言 |
| --- | --- | --- |
| U-01 | `sharedFields(HomePage.fields)` 遍历 `tabs` | 精确返回首页全部 11 个非 localized 共用字段（含 5 个 Tab），不含 `introduction`、`*Section` (`ui`) 与 `_sbase_*` (`virtual`) |
| U-02 | `plainValue` / `sameValue` 归一化 | `null`/`''`/`undefined`/`[]` 互等；`[{ id: 3 }]` 等价 `[3]`；有序数组 `[1, 2]` **不等价** `[2, 1]` |
| U-03 | `sharedValuesOf` 与 `englishPublishBody` | 对 Quotes 与 HomePage 表单数据均动态输出全部 `_sbase_*`，且请求体不含任何明文共用字段或明文英文字段 |

#### B. 集成测试（新增 `tests/integration/cms/hiy93-shared-fields.test.ts`，覆盖 WAL 与 `delete` 双模式）
| 编号 | 实体 | 场景 | 关键断言 |
| --- | --- | --- | --- |
| I-01 | `Quotes` | 旧页未改表单 + B 刚存 `sourceUrl` / `sourceArticle` 草稿 → A 单语发英文 | 返 **409**（含 `Source URL`/`外部出处` 标签）；公开行仍为旧值；B 草稿保留；零新增版本；不触发 `HIY78_CONNECTION_EVICTED` |
| I-02 | `Quotes` | 旧页未改共用字段只改中文 + B 刚存 `sourceUrl` 草稿 → A 单语发英文（模拟 Step 1 + Step 2） | Step 1 返 200（保留 B 的 `sourceUrl`，仅保存 A 中文草稿）；Step 2 带旧基线返 **409**；线上 `sourceUrl` 与双语公开文本不变 |
| I-03 | `Quotes` | 旧页 + B 刚改 `sourceUrl`（草稿或已发布）→ A 单语发中文 / 双语发布 | 返 **409**；线上与草稿 `sourceUrl` 均不被旧表单覆盖 |
| I-04 | `Quotes` | 旧页 + A **有意修改** `sourceUrl`（且 B 未改）→ 单语发英文 / 单语发中文 | 返 **200**；新 `sourceUrl` 与所选语言上线；另一语言公开文本不变；独立只读连接核验落盘 |
| I-05 | `Quotes` | 旧页 + B 仅改**英文 `text` 草稿**（未改共用字段）→ A 单语发中文 | 返 **200**（**双语互不串扰回归**，无假 409） |
| I-06 | `Quotes` | 同页连续修改 `sourceUrl` 并保存/发布两次（`U1 → U2 → U3 → U1`） | 均返 **200**，响应 `_sbase_sourceUrl` 持续推进，无假 409 |
| I-07 | `HomePage` | 旧页 + B 刚改 **标量/上传共用字段**（`featuredPortrait`、`studioLogo`、`studioEmail`、`briefYear`）草稿 → A 单语发英文 / 发中文 / 双语发 | 均返 **409**（精确报出对应字段双语标签）；线上公开值不变；B 草稿保留；**写锁立即释放**（后续合法发布 < 5s 完成，无 90s 看门狗告警） |
| I-08 | `HomePage` | 旧页 + B 刚修改 **关系与排序**（`featuredArtwork`、以及 `figureWorks`/`featuredExhibitions`/`quotes` 增删与**拖拽调序 `[a, b] → [b, a]`**）→ A 单语发英文 | 均返 **409**；线上 `home_page_rels` 顺序与成员不变；B 的新顺序草稿不被覆盖 |
| I-09 | `HomePage` | 旧页 + A 有意修改 `studioEmail` / `featuredPortrait` / `quotes` 顺序（B 未改）→ 单语发英文 | 返 **200**；新共用字段与英文 `introduction` 上线；中文 `introduction` 保持旧公开值；独立只读连接核验 `home_page` 列与 `home_page_rels` 顺序 |
| I-10 | `Quotes` + `HomePage` | **HIY-78 同锁并发竞态**：`Promise.all([草稿改共用字段, 单语发布])` 连续多轮并发 | 两者严格 FIFO 串行：若草稿先获锁写入则发布必返 409（绝不泄漏）；若发布先获锁则发布成功后草稿再写入（公开行与最新草稿清晰一致），独立只读连接核验 `latest=1` 唯一且无状态漂移 |
| I-11 | `HomePage` | **HIY-48 交互回归**：未分配编辑 403 零锁泄漏；仅分配 `homePage` 的编辑遇到含不可见草稿作品的冲突 | 未分配编辑 403 锁外拒绝；受限编辑 409 响应不含任何未公开作品标题（隐私脱敏）；锁立即释放 |
| I-12 | `Quotes` + `HomePage` | 直接 API 调用（不带 `_sbase_*`）与 `RevertToPublished`（`discard-draft`）后再次编辑发布 | 既有无基线 API 行为 100% 兼容；还原后 `_sbase_*` 同步刷新，再次编辑发布成功 |

#### C. 真实浏览器 E2E 测试（新增 `tests/e2e/admin/hiy93-shared-fields.spec.ts`，EN/ZH 双界面语言）
| 编号 | 场景 | 关键断言 |
| --- | --- | --- |
| E-01 | **金句旧页 + B 改 `sourceUrl` 草稿 + A 未改表单点「发布到英文」**（EN/ZH） | 出现 1 条 `[data-operation-notice]` 错误提示含 `Source URL` / `外部出处`，0 个全局 toast；前台 `sourceUrl` 保持旧公开值；A 未被强制跳页 |
| E-02 | **金句旧页 + B 改 `sourceUrl` 草稿 + A 改中文引文点「发布到英文」**（EN/ZH） | 触发 HIY-92 `partial-conflict` 提示（「中文草稿已保存；英文未发布：存在发布冲突」+ `外部出处`）；中文草稿已存、B 的 `sourceUrl` 草稿保留、前台均未泄漏；刷新查看后可正常重试发布 |
| E-03 | **金句旧页 + A 有意改 `sourceUrl` 与英文点「发布到英文」** | 成功发布英文与新 `sourceUrl`，中文公开值不变，状态栏显示「已更改 / Changed」 |
| E-04 | **首页旧页（在首屏 Tab）+ B 改 `studioEmail` / `featuredPortrait` / `quotes` 顺序草稿 + A 点「发布到英文」**（EN/ZH） | 出现冲突提示含对应字段标签；前台首页公开值与顺序均未被污染；A 本地未保存输入完整保留不丢失 |
| E-05 | **首页旧页 + B 改 `studioEmail` + A 同页改 `studioEmail` 点「保存草稿」** | 409 拒绝并保留 A 输入（可编辑可重试），B 的值不被覆写 |

---

### 4.2 与当前在途 PR 队列的共享文件冲突评估

基于 `origin/main`（`f7d2eee7`）与各在途 PR 当前真实改动文件的逐项核对：

| 在途 PR | 主题 | 与 HIY-93 重叠文件 | 冲突等级 | 合并协调建议 |
| --- | --- | --- | --- | --- |
| **PR #24**（`HIY-81`） | 显式保存按 autosave 语义保留在途输入 | `src/collections/Quotes.ts`（PR #24 改 `admin.components.edit`，HIY-93 改 `fields` 与 `validateSourceUrl`）<br>`src/globals/home.ts`（PR #24 改 `admin.components.elements`，HIY-93 改 `fields`）<br>`src/payload-types.ts` | **低**（行区间完全分离，无语义冲突） | 任一先合均可轻松 rebase；rebase 后保留 PR #24 的 `SaveDraftButton` 并重跑 `pnpm generate:types` |
| **PR #20**（`HIY-63`） | 文章摘要并入正文 | `src/fields/language-pair.ts`（**均改动 `languagePairs()` 函数**：PR #20 新增 `retired(field)` 跳过 `NoField`）<br>`src/payload-types.ts` | **中**（同函数小 hunk 冲突） | **建议 PR #20 先合或 HIY-93 在 `languagePairs()` 中保留 `retired(field)` 判定**，使退役共用字段（如 `displayOrder`/`sortOrder`）也不生成 `_sbase_*` |
| **PR #35**（`HIY-73 Phase 2B`） | `payload@3.94.2` 原子上传 pinned-patch | `src/fields/language-pair.ts` 在 PR #35 分支中仅含已合入 `origin/main`（`f7d2eee7`）的 PR #34 改动，rebase 后**实际零重叠** | **无** | 无冲突，独立推进 |
| **PR #36**（`HIY-9`） | 强制后台 TOTP MFA + 邮件设置 | 仅 `src/payload-types.ts`（重生成即可）；不触碰任何发布/语言/金句/首页源码 | **极低** | 若 PR #36 先合，HIY-93 新增 E2E 用例复用合入后的 `archive-fixtures.ts` / MFA 登录辅助即可 |
| **PR #31**（`HIY-106`） | 统一页脚 + 首页工作室微信号/二维码 | `src/globals/home.ts`（PR #31 在 Studio Tab 新增 `studioWechatId`、`studioWechatQr`，HIY-93 仅改外层 `languagePairs(..., { trackShared: true })`） | **极低** | 动态发现机制将自动保护 PR #31 新增的 2 个共用字段，合并后建议在回归用例中覆盖 `studioWechatId` |

---

## 5. 评审通过后的实施门禁

待 **YYH网站总监** 评审通过本方案（并确认第 3.5 节的 409 文案与范围界定）后，实施阶段按以下门禁推进：
1. 新建功能分支（基于届时最新 `origin/main`），实现第 3.3 节全部改动；
2. 补齐第 4.1 节全部单元测试、双模式（WAL + `delete`）集成测试与双语 Playwright E2E 测试；
3. 在独立临时数据库执行完整门禁：`pnpm lint`、`pnpm typecheck`、`pnpm build`、`env -u PUBLIC_LOCALES pnpm test:coverage`、以及定向后台 E2E（含 `hiy93-shared-fields.spec.ts`、`partial-publication.spec.ts`、`publish-menu.spec.ts`、`save-twice.spec.ts`、`revert-to-published.spec.ts`、`hiy48-permissions.spec.ts`）；
4. 提交 PR 走独立代码复审与 QA 验收，不提前合入或上线。

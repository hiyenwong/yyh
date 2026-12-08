# YYH 官方网站与内容管理后台设计

**日期：** 2026-12-09  
**状态：** 已按用户决定收敛范围；技术选型为实施建议  
**原型：** `desgin/modao_file/3正式页总 html/正式页总-演示.html`  
**在线原型：** https://modao.cc/proto/cCdPTCM6tkmu7t3tN8gHGe/sharing?view_mode=inspect&screen=rbpVStjROWHqiNYBf

## 1. 意图与成功标准

建设余友涵艺术家官方网站和内容管理后台。公开站准确保留墨刀原型的艺术档案与编辑式视觉语言，并让编辑人员无需修改代码即可维护中英文内容、作品、展览、文章、出版物和年表。

上线时必须同时满足：

- 公开访客能够浏览、搜索、筛选、查看详情并切换中英文。
- 编辑能够在 `/admin` 完成内容录入、关联、上传、预览和发布。
- 草稿不会出现在公开查询、搜索、年表、站点地图或静态页面中。
- 原型里的占位数据、失效跳转和假筛选不进入生产实现。
- 数据库与媒体可在单实例服务器上持久化、备份和恢复。

## 2. 用户已确定的范围

- 直接制作官方网站与后台，不扩展为复杂研究平台。
- 前端、后端、CMS 配置和测试统一使用 TypeScript。
- 数据库使用 SQLite。
- 视觉和页面内容以提供的墨刀在线原型及本地导出资料为依据。

## 3. 目标、非目标与反目标

### 3.1 P0 目标

- 完整公开官网：首页、作品、作品详情、年表、简介、展览详情、文章详情、出版物详情和全站搜索。
- 完整内容后台：认证、角色、内容 CRUD、媒体、关联、草稿、版本、发布和预览。
- 中英文内容与界面，稳定且可分享的 URL。
- 桌面和移动端、键盘操作、语义 HTML、SEO 和性能预算。
- 单实例 TypeScript 应用，SQLite 与媒体目录持久化。

### 3.2 P1 增强

- JSON 批量内容导入及导入报告。
- 旧 URL 重定向与内容变更审计报表。
- 隐私友好的访问统计。

P1 不阻塞首个可上线版本。

### 3.3 非目标

- 公众注册、登录、收藏、评论、投稿或社交功能。
- 购买、支付、库存、询价或会员系统。
- 多租户、多站点、复杂工作流或自定义可视化页面搭建器。
- Elasticsearch、独立搜索服务或知识图谱。
- 多实例水平扩展、读写分离或实时协作。

### 3.4 反目标

- 将 18 张原型画布逐一复制成 18 个生产页面。
- 把 Payload 自动生成的通用后台外观搬到公开官网。
- 把原型示例文本当成已核实的艺术家史实。
- 为简单官网引入微服务、Kubernetes 或独立前端／后端仓库。

## 4. 方案比较与决定

### 方案 A：Next.js＋Payload＋SQLite（采用）

公开站、后台和 API 位于同一个 Next.js 应用；Payload 提供后台、认证、权限、版本、草稿、Local API、REST API 和媒体能力。

**优点：** 全部 TypeScript；内容模型代码化；后台无需从零开发；服务端可直接调用 Local API；单实例交付简单。  
**代价：** 需要遵循 Payload/Next.js 的版本兼容和构建方式；SQLite 限制单写入节点。

### 方案 B：Next.js＋Directus＋SQLite

Next.js 负责公开站，Directus 独立提供后台和 API。

**优点：** 后台数据建模直观，公开站与 CMS 进程解耦。  
**代价：** 两套服务、两种技术生态；预览、类型同步、部署和权限集成成本更高。

### 方案 C：Next.js＋NestJS＋自定义 React 后台

完全自行实现 API、认证、后台和发布系统。

**优点：** 技术边界完全可控。  
**代价：** 重复建设 CMS 已有能力，开发与测试范围明显扩大，不符合当前需求。

**决定：** 采用方案 A。复用 Payload 官方 website/with-postgres 模板的分区与测试思路，但使用稳定 Payload 3 和 SQLite，不复制模板主分支中的 Payload 4 beta 依赖。

实施假设（为直接推进而确定，可在资料到位后单独调整）：

- 当前没有旧站数据库、正式内容表或媒体清单，首版以 CMS 人工录入为正式内容来源；JSON 批量导入不阻塞首发。
- 每条内容的中英文必填字段齐全后才能发布，不采用实验性的逐语言独立发布；只有可选字段允许回退英文。
- 首发交付可移植的单实例 Docker 应用和宿主机反向代理/TLS 接入方式。`DATA_DIR`、`MEDIA_DIR`、`BACKUP_DIR` 均为持久化挂载；站外备份复制由目标 VPS／云平台部署配置负责。

## 5. 技术框架与固定版本

| 层 | 技术 |
|---|---|
| 语言 | TypeScript 6.0.3，严格模式 |
| 运行时 | Node.js 24.22.3 |
| 包管理 | pnpm 10.31.0，提交 lockfile |
| Web | Next.js 16.5.1 App Router、React 19.3.1 |
| CMS/API | Payload 3.94.2、`@payloadcms/next` 3.94.2 |
| 数据库 | SQLite，经 `@payloadcms/db-sqlite` 3.94.2、Drizzle ORM、libSQL |
| 富文本 | `@payloadcms/richtext-lexical` 3.94.2 |
| 图片 | Sharp、Payload 图片尺寸、Next.js Image |
| 前端样式 | CSS Modules、CSS custom properties；不引入 Tailwind 或组件库 |
| 界面文案 | next-intl 4.17.1；内容字段使用 Payload localization |
| 动效 | CSS transform/opacity，必要时轻量 JS；不引入 GSAP |
| 单元/集成测试 | Vitest 5.1.2、Testing Library |
| E2E/视觉测试 | Playwright 1.65.2 |
| 部署 | 单个 Next.js Node 进程、持久化数据卷、反向代理和 TLS |

Payload 相关依赖必须保持完全相同的 3.94.2 版本。Node 24.22.3 是环境前置条件；当前终端 Node 22 不用于项目实施。

## 6. 总体架构

```text
Browser
  ├─ Public Next.js pages (/en, /zh)
  └─ Payload Admin (/admin)
             │
             ▼
Next.js application
  ├─ React Server Components
  ├─ Content repository functions
  ├─ Payload Local API / public REST API
  ├─ Preview + revalidation routes
  └─ Payload authentication and RBAC
             │
             ├─ SQLite: DATABASE_URL=file:/var/lib/yyh/yyh.db
             └─ Media:   MEDIA_DIR=/var/lib/yyh/media
```

公开页面优先使用 Payload Local API，避免服务器内 HTTP 自调用。只有搜索、年表聚合等需要独立请求契约的能力使用 Route Handler。所有查询必须经内容仓储函数，不在 React 组件中散落 Payload 查询。

SQLite 采用单写入节点。生产环境只允许一个应用实例访问数据库文件；数据库和媒体必须位于持久化卷，禁止部署到临时文件系统或按多副本扩容。

## 7. 公开站功能清单

### 7.1 全局

- 响应式页头、主导航、当前栏目、页尾和联系方式。
- 英文 `/en` 与中文 `/zh`；`/` 重定向到 `/en`。
- 语言切换保留当前内容路由；中英文必填字段齐全后才发布。仅可选字段缺失时回退英文并记录内容警告，hreflang 只指向实际发布版本。
- 全站搜索入口、键盘关闭、无结果和错误状态。
- 自定义 404；未知路由不得静默跳回年表。

### 7.2 首页

- 后台可配置代表作、作品分类入口、展览、文章引文和艺术家摘要。
- 保留非对称编辑式布局，不用统一卡片网格替代原设计。
- 所有入口指向真实发布内容，无空链接。

### 7.3 作品列表

- 四列桌面网格及移动端重排。
- 题材、年代、媒介、基底、尺寸档筛选。
- 日期、标题、尺寸排序；默认 `date-desc`。
- 每页固定 20 件，显示真实总数与分页。
- 同组条件 OR，不同组条件 AND；`All` 清除该组条件。
- 筛选和排序变化后回到第 1 页；非法页码显示空结果并提供返回有效页入口。
- 查询状态写入 URL：`genre`、`medium`、`support`、`size`、`from`、`to`、`sort`、`page`。

### 7.4 作品查看器

- 等比显示方形、横向、竖向作品，不裁切或拉伸。
- 采用“实际效果”版本：作品直接落在页面底色上，不使用额外展示台。
- 显示真实标题、创作日期、媒介、基底和尺寸。
- 顺序继承进入详情时的作品筛选与排序；无上下文时使用默认公开顺序。
- 支持前后作品、键盘左右键、Escape／关闭返回、首末张禁用。
- 返回时恢复列表 URL、页码和滚动位置；直接深链时回退到作品列表。

### 7.5 年表

- 同一时间轴聚合生平、作品、展览、文章／新闻和出版物。
- 默认 `types=biography`；brief 显示为页首介绍，不作为可复制的年表实体。
- 年代筛选、内容类型开关、按年份分组和 More／Collapse。
- 默认每类每年显示 3 条，其余原位展开；展开状态进入 URL 的 `expanded` 参数。
- 筛选状态进入 URL：`from`、`to`、`types`。
- 年表卡片进入对应已发布详情；不复制独立详情内容到年表。

### 7.6 简介与内容详情

- About：完整生平、语录、照片、收藏和联系方式，不截断正文。
- 展览：资料、海报、正文、现场图、参展作品。
- 文章：文献／新闻类型、标题、作者、来源、日期和完整正文。
- 出版物：封面、目录文本、内页、书目信息和封底；图片可键盘操作放大。
- 所有详情支持直接 URL、明确返回目标和浏览器历史。

### 7.7 全站搜索

- 搜索已发布作品、展览、文章和出版物的标题、摘要与作者。
- `q` 去除首尾空白后长度为 2–80；结果按类型分组并分页。
- SQLite `LIKE` 满足当前规模，不承诺中文分词、相关度排序或拼写纠正。
- 查询写入 `/[locale]/search?q=...&page=...`。

### 7.8 SEO 与分享

- 每页唯一 title、description、canonical 和 hreflang。
- 内容级分享图；无分享图时使用站点默认图。
- 自动生成仅含已发布内容的 sitemap 和合理 robots。
- 适当的 Person、VisualArtwork、Event、Article、Book 结构化数据。

## 8. 后台功能清单

- `/admin` 登录、退出、登录失败锁定和会话管理。
- `admin`：全部内容、用户和设置权限。
- `editor`：内容、媒体、分类与预览权限；不能管理用户或修改权限。
- 内容列表搜索、筛选、排序、分页和批量发布。
- 中英文编辑、草稿、版本差异、恢复、定时发布以外的手动发布流程。
- 媒体上传、替换、替代文本、版权／来源、焦点和派生尺寸。
- 内容关联选择器及无效／未发布关联警告。
- 首页、About、导航、联系方式和默认 SEO 的 Singleton 编辑。
- 保存草稿、预览草稿、发布和发布后缓存失效。
- 用户管理仅限 admin；禁止编辑器提升自身权限。
- 开发种子数据与生产正式内容严格分离。

## 9. 内容模型

所有内容集合共享：`id`、稳定 `slug`、`status=draft|published`、`createdAt`、`updatedAt`。可翻译显示字段设置 `localized: true`；slug 全语言共享，避免多语言关联分裂。

| 集合 | 关键字段与关系 |
|---|---|
| `users` | email、password、role=admin|editor |
| `media` | file、alt(localized)、caption(localized)、credit、copyright、focalPoint |
| `taxonomyTerms` | kind=genre|medium|support、name(localized)、slug |
| `artworks` | title、dateValue、datePrecision、year、taxonomy 关系、height/width/depth、unit=cm、sizeBucket=s|m|l|unknown、images、summary、body、SEO；exhibitions/articles/publications 仅通过反向查询或 join 展示 |
| `exhibitions` | title、startDate、endDate、venue、city、country、curators、poster、summary、body、gallery、artworks、SEO |
| `articles` | type=literature|news、title、author、source、publishedAt、summary、body、relatedArtworks、relatedExhibitions、SEO |
| `publications` | title、publishedAt、isbn(unique, nullable)、authors、publisher、cover、gallery、contentsText、body、bibliography、relatedArtworks、SEO |
| `biographyEvents` | dateValue、datePrecision、year、title、body、image、sortOrder |

年表不另存所有实体副本：聚合已发布 `biographyEvents`、`artworks`、`exhibitions`、`articles` 和 `publications`。内容标题、日期和图片始终引用源记录。

Globals：

- `homePage`：各编辑区内容关系与摘要。
- `aboutPage`：完整生平、语录、照片、收藏和联系方式。
- `siteSettings`：导航、默认 SEO、社交链接、工作室邮箱和默认分享图。

一致性规则：

- slug 在所属集合唯一，仅允许小写字母、数字和连字符。
- ISBN 去除连字符与空白后唯一；未知时为空，不填重复占位值。
- `datePrecision=day|month|year`；`year` 从 `dateValue` 派生并用于筛选。
- 公开关联只返回已发布目标；未发布关系保留在后台但不泄露。
- 作品—展览只在 `exhibitions.artworks` 编辑；文章和出版物的作品／展览关系也只保留一个可编辑侧，另一侧通过查询或 join 派生，禁止双向数组重复维护。
- 删除被引用内容前返回引用清单，不静默留下死链。

## 10. 路由与查询接口

### 10.1 页面路由

```text
/                               -> /en
/[locale]                       首页
/[locale]/works                 作品列表
/[locale]/works/[slug]          作品详情
/[locale]/timeline              年表
/[locale]/about                 简介
/[locale]/exhibitions/[slug]    展览详情
/[locale]/articles/[slug]       文章详情
/[locale]/publications/[slug]   出版物详情
/[locale]/search                搜索结果
/admin                          Payload 后台
```

`locale` 只允许 `en|zh`；其他值返回 404。

### 10.2 TypeScript 内容契约

```ts
type Locale = 'en' | 'zh'
type ArtworkSort = 'date-desc' | 'date-asc' | 'title-asc' | 'size-desc' | 'size-asc'
type TimelineType = 'biography' | 'artwork' | 'exhibition' | 'article' | 'publication'

type MediaImage = {
  url: string
  alt: string
  width: number
  height: number
  credit: string
  caption?: string
}

type TimelineQuery = {
  from?: number
  to?: number
  types: TimelineType[]
  expanded: Array<`${number}:${TimelineType}`>
}

type TimelineEntry = {
  id: string
  type: TimelineType
  year: number
  dateValue: string
  title: string
  summary?: string
  image?: MediaImage
  href: string
}

type TimelineYear = {
  year: number
  entries: TimelineEntry[]
}

type ArtworkFilters = {
  genre: string[]
  medium: string[]
  support: string[]
  size: Array<'s' | 'm' | 'l' | 'unknown'>
  from?: number
  to?: number
  sort: ArtworkSort
  page: number
  limit: 20
}

type Paginated<T> = {
  docs: T[]
  totalDocs: number
  page: number
  totalPages: number
  hasNextPage: boolean
  hasPrevPage: boolean
}
```

内容仓储位于 `src/lib/content/`，公开函数只返回已发布内容：

- `listArtworks(locale: Locale, filters: ArtworkFilters): Promise<Paginated<ArtworkCard>>`
- `getArtwork(locale: Locale, slug: string, draft?: boolean): Promise<ArtworkDetail | null>`
- `getArtworkSequence(locale: Locale, filters: ArtworkFilters): Promise<string[]>`
- `getTimeline(locale: Locale, query: TimelineQuery): Promise<TimelineYear[]>`
- `searchContent(locale: Locale, query: string, page: number): Promise<Paginated<SearchResult>>`

### 10.3 HTTP 端点

Payload 自动生成 `/api/<collection>`；公开读权限只返回已发布内容。

- `GET /api/timeline?locale=en&from=1950&to=2000&types=artwork,exhibition`
- `GET /api/search?locale=en&q=mountains&page=1`
- `GET /api/preview?token=...&path=...`：校验 HMAC token、启用草稿预览。
- `POST /api/revalidate`：仅接受 Payload 服务端签名事件。
- `GET /api/health`：进程与数据库只读健康检查，不暴露环境信息。

## 11. 安全、隐私与可靠性

- 所有密钥使用环境变量；启动时验证 `PAYLOAD_SECRET`、`DATABASE_URL`、`PREVIEW_SECRET`。
- 登录连续失败 5 次锁定 15 分钟；后台仅 HTTPS，Cookie 使用 HttpOnly、Secure、SameSite。
- 所有写操作要求认证及对应角色；禁止仅在前端隐藏管理按钮。
- 公开 API 使用字段选择，不返回草稿、用户、邮箱哈希、内部备注或版本历史。
- 上传仅允许 JPEG、PNG、WebP、AVIF，单文件最大 20 MiB；服务端检查真实 MIME 和尺寸。
- 本地媒体公开派生图的直链不能继承内容草稿权限；禁止把禁运或未公开原图上传到公共媒体目录。需要保密原图时，必须在独立增强任务中实现受鉴权的私有媒体存储。
- 富文本使用受控 Lexical 节点；禁止任意脚本和未消毒 HTML。
- `/api` 每 IP 120 请求／分钟；搜索另限 30 请求／分钟；超限返回 429。
- 生产 CSP 使用每请求 nonce；公共页面禁止 `script-src 'unsafe-inline'`。
- 详情预览校验签名和允许路径，防止开放重定向及伪造草稿访问。
- 每日备份 SQLite 在线快照与媒体；保留 7 个日备份和 4 个周备份，并定期恢复演练。
- 健康检查和日志不输出密钥、数据库内容或个人信息。

## 12. 体验与性能约束

- 断点验收：320、375、768、1024、1440、1920；无水平页面滚动。
- 键盘可完成导航、搜索、筛选、年表、查看器和详情关闭。
- 可见焦点、语义标题、landmark、alt、当前状态和非颜色提示。
- 支持 `prefers-reduced-motion`；动画仅 transform/opacity。
- LCP < 2.5s、INP < 200ms、CLS < 0.1、FCP < 1.5s、TBT < 200ms。
- 公开页面 JS < 300 KiB gzip、CSS < 50 KiB gzip；首页以更严格的 150/30 KiB 为目标。
- 所有图片有明确宽高；首屏主图 eager/high priority，其余 lazy。
- 字体最多两族，`font-display: swap`，只预加载实际关键字体。

## 13. 测试与验收

- Vitest：数据验证、权限、查询、筛选、分页、搜索、年表聚合和工具函数。
- Payload 集成测试：每个测试 worker 使用独立临时 SQLite 文件并执行迁移。
- Playwright：后台登录和发布流程、公开核心用户流、深链、返回、键盘和移动端。
- 视觉回归：关键页面在 320、768、1024、1440；有明暗主题时才测试双主题。
- 自动可访问性检查加人工键盘检查；自动工具通过不等于完整 WCAG 认证。
- CI 顺序：format check → lint → typecheck → unit/integration → build → E2E。
- 每个任务先写失败测试，再实现，再重构；业务代码覆盖率最低 80%。

## 14. 内容方必须提供的上线资料

- 已核实的中英文作品目录、日期、媒介、尺寸及分类。
- 展览、文章／新闻、出版物和生平的权威记录及相互关系。
- 高分辨率图片、版权、摄影者、来源和可用范围。
- 正式域名、联系邮箱、社交链接和默认分享图。
- 字体文件或授权；若未提供，使用合法可自托管的替代字体。

原型中的重复 1989 元数据、出版日期冲突、Last/Late Style 冲突和 1000 件作品文案均不得直接导入生产。

## 15. 实施顺序与文档拆分

1. 后端／CMS 计划：项目基础、SQLite、认证权限、内容模型、查询、预览、备份与种子数据。
2. 公开官网计划：设计系统、页面、真实数据接入、交互、SEO、响应式、无障碍和性能。

后端计划完成后可独立验收后台与 API；前端计划复用其内容契约和测试数据，完成后验收整站。执行前需要审查计划并选择任务执行方式。

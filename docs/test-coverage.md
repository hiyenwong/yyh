# 官网和后台功能测试

首次运行时安装 Playwright 浏览器，然后执行 `pnpm test`。测试使用单独的 SQLite、媒体目录和随机生成的账号。设计样本的公开浏览器用例运行在 Chromium、Firefox 和 WebKit。CMS 用例使用真实的 Payload、SQLite 和 Chromium。

```sh
pnpm exec playwright install chromium firefox webkit
pnpm test
```

| 功能 | 自动用例 |
| --- | --- |
| 导航、首页、中英文、地址切换、自定义 404 | 公开站的 `home`、`shell`、`metadata`、`works`，后台的 `archive-flows`、`publishing` |
| 作品的题材、年代、媒介、基底、尺寸、排序、分页和空结果 | 单元测试 `queries`，公开站的 `works`，真实数据库用例 `catalogue` |
| 作品详情、前后件、键盘、关闭、列表查询和滚动恢复 | 公开站的 `works`、`design`，真实数据库用例 `catalogue`、`publishing` |
| 年表聚合、年代和类型、新闻与文献、展开收起、空结果 | 单元测试 `queries`，公开站的 `editorial`，真实数据库用例 `catalogue`、`archive-flows` |
| 简介、展览、文章、出版物、相关作品、图册键盘放大 | 公开站的 `editorial`、`design`，真实数据库用例 `archive-flows` |
| 全站搜索、参数校验、结果分页、双语和草稿隔离 | 公开站的 `editorial`，真实数据库用例 `catalogue`、`versions`，SQLite 集成测试 `editorial`、`archive` |
| 标题、canonical、hreflang、分享图、结构化数据、robots 和 sitemap | 公开站的 `metadata`，真实数据库用例 `archive-flows`、`versions`、`publishing` |
| 后台登录、退出、会话、角色、账号锁定、权限控制 | 浏览器用例 `auth`、`archive-flows`、`versions`，集成测试 `auth-access` |
| 后台界面语言、中英文表单、界面与文档语言独立、双语校验 | 浏览器用例 `language` |
| 后台表单、双语草稿、发布、批量发布、版本恢复、删除 | 浏览器用例 `editing`、`archive-flows`、`publishing`、`versions`，集成测试 `artworks`、`editorial` |
| 草稿预览、签名、有效期、语言绑定和缓存策略 | 浏览器用例及单元测试 `preview` |
| 媒体校验、派生图、焦点、换图、版权和关联保护 | 浏览器用例 `media`，集成测试 `media-taxonomy`、`artworks` |
| 首页、简介与工作室配置、分类、设计数据导入及重复运行 | 浏览器用例 `archive-flows`、`publishing`，集成测试 `archive`、`media-taxonomy` |
| 备份、恢复、校验、日周保留策略 | 集成测试 `backup` |
| 健康响应、环境变量、生产 CSP 和请求限额 | 集成测试 `health`，单元测试 `env`、`traffic`、`proxy` |
| 响应式布局、键盘、可访问性与设计布局 | 公开站的 `accessibility`、`works`、`design`，含六种屏宽和 axe 自动检查 |

## 验收边界

旧规格中还列有后台填写的 SEO 覆盖及站点默认分享图、导航或社交链接配置应用到官网、健康端点探测 SQLite、简介页 Person 结构化数据。当前代码没有完成这些行为，仍是待验收项。现行预览入口为 `/[locale]/preview/[collection]/[id]`，前台随请求读取已发布记录，因此采用它们的实际 URL 和发布结果验收。

设计用例检查布局与交互和六种屏宽。逐像素对照墨刀、人工无障碍验收及线上真实用户 INP 仍需独立验证。性能预算用 Lighthouse，运行方式见 [README](../README.md)。

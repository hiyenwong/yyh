# PR #5 合入 HIY-74 验证

2026-12-29，Node 24.22.3。由已复审的 8fd3527 合入 main 的 bd6572d，保留 HIY-74 原端点、访问控制、锁、筛选及草稿保全实现；删除 languages.ts 中重复的 isBulkTakeDown、widenStatusCondition 及其专用辅助函数。后台继续并排编辑简体中文与英文。最终核对时 main 新增 e6244af（PR #8），亦合入其前台筛选、分页和配套测试；版本 1.1.2 随 main 带入，本分支不另发版或打标签。

## 业务断言

- languages.test.ts 的双方断言均保留：原生发布只影响列表语言，批量下线两语，访客不可读，最新草稿完整。
- HIY-74 的版本裁剪测试改读配置上限，并实际生成上限加两次更新；本分支为 50，不降低断言。其余访问、锁、故障注入、原生操作委派等测试保留。
- 合入后的相关集成测试 65/65；完整单元及集成覆盖率 50 文件、505 项通过，语句 95.25%、分支 88.62%、函数 96.26%、行 97.16%。

## D1 有界面浏览器证据

命令：`pnpm test:e2e:admin tests/e2e/admin/bulk-unpublish.spec.ts --headed --trace on`，实际 Chromium 窗口，隔离临时 SQLite 及上传目录、自动生成测试账号密码、仅 127.0.0.1:3101，4/4 通过（30.4 秒）。原日志见 [d1-headed.log](d1-headed.log)。

- 金句：搜索、状态筛选各跨 22 条/3 页下线；重开及刷新后中文和英文最新稿都保留，访客刷新不可读，搜索外记录仍公开。
- 双语文章：22 条混合仅英文公开、仅中文公开、两语公开；最新中文稿均为 draft。列表使用 `status equals draft`，保留相同搜索条件。分别手选两条与跨页全选 22 条，经原生确认窗口提交，响应 docs 精确等于所选 IDs、errors 为空。
- 每一条文章逐语断言访客状态及完整双语草稿；未选中记录保持原公开状态。另设同样命中搜索、但最新状态 published 的筛选外记录；下线后两语访客仍为 200，完整草稿（含 updatedAt）与操作前完全一致。
- 选中记录重开编辑及刷新，两语最新文字保留。截图见 [screenshots](screenshots)。
- 适配组合后的中文主表单/英文并排输入：重开断言分别定位 #field-text 与 #field-_other_text，保留两语草稿检查。界面语言 cookie 在导航前设置，避免切换界面刷新打断确认窗口。

## 总监四处小改

React Select 的 rs__input 内联可见性由切换中的表单选择器覆盖；仅 locale 非中文期间，以 window capture 拦 Ctrl/Cmd+S，切换完成移除监听；窄屏日期行高改为 1.3；修正 LanguagePair 注释缩进。

`language-switching.spec.ts` 与 `narrow-extras.spec.ts` 共 12 项通过：延迟 locale=zh 请求 3 秒期间输入不可填写、rs 输入无法 focus/Tab 进入、Ctrl 与 Cmd 保存不发送内容写入；切换后选择器恢复聚焦及下拉，正常快捷键新建保存双语草稿，中文/英文分别发布正确；390px、200% 字号下面包屑无横向/纵向裁切，日期多行文字不重叠。

完整联合回归与最终精确 HEAD、GitHub CI 结果见 PR #5 本轮验证记录。未访问生产、未合并、未交 QA；Firefox、Safari、真机触控由 QA 验收。共用字段陈旧及冲突提示文案两个另案不改。

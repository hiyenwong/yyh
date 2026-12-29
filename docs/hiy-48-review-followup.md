# PR #21 总监复审后的回归维护

范围：完成总监要求的非 695 回归和覆盖率核对；695 修复留在独立任务，合并顺序为
**#18 → #19 → 695 修复 → #21 → #20**，本分支不合并任何 PR。

## 本轮修正

完整后台回归中，`save-twice.spec.ts` 的新图片拒绝后重试用例，在执行上传断言前
等待 `page.goto(..., waitUntil: load)` 超过 10 秒。失败快照中表单已渲染。

改为等待 DOM 和实际字段/保存控件就绪，不依赖整个窗口 `load` 或 `networkidle`。
测试主动挂起一个非必要图片请求，直到上传拒绝和重试断言全部完成才释放，以验证
这个就绪条件。仍然断言：英文替代文字缺失时整次上传被拒、记录数保持零、错误显示
用户字段名、修正后只创建一张图片。没有延长超时、重试掩盖或削弱功能断言。

针对性生产服务器复测：`save-twice.spec.ts` **5 passed (8.1s)**；变更文件 ESLint
和类型检查通过。产品代码、quote 实现、依赖版本和覆盖率配置保持不变。

## 695 分类及覆盖率口径

本轮全量覆盖率跑：**572 passed / 7 原有 skipped / 1 failed**。唯一失败是
`quote-single-language.test.ts` 中“从未发布的 quote 仅发布英文，保留中文草稿”。
期望 `Draft中文`，草稿读取实际为 `null`。

独立测试库诊断复现了 695 的完整签名：published 行 id=3 和 snapshot 行 id=4
同时为 `latest=true`，两行 `updatedAt` 均为 `2026-12-29T21:57:05.931Z`；
published 行中文为 null，snapshot 行中文仍为 `Draft中文`。它与 695 正式 RCA
的同毫秒 latest 清扫遗漏相符，不另立不同根因单，也不在 PR #21 中修该实现。

既有门槛为全局 statements/branches/functions/lines 各 80%，不是逐文件门槛。
本轮分别为 **94.42% / 88.16% / 95.04% / 96.88%**，没有门槛缺口，未修改
include/exclude 或跳过源代码测试。完整命令仍以非零退出，不能称为本地全量全绿。

后台复核仅临时通过 CLI 排除下列两个 695 用例（未修改 `.skip` 或测试配置）：

- `quote: publishes English alone from the menu (en, with unsaved text)`
- `quote: publishes English alone from the menu (zh, with unsaved text)`

695 合入后必须去掉该 CLI 排除，重新运行完整后台与覆盖率，并核对剩余金句用例。
最终完整非 695 回归结果和对应提交的 CI 状态在 PR #21 描述中记录。

## 复现命令

使用 Node 24.22.3、已构建的生产服务器和后台测试配置生成的独立数据库：

```sh
PUBLIC_LOCALES=en,zh E2E_ADMIN_PORT=3125 pnpm exec playwright test \
  --config playwright.hiy48.config.ts \
  --grep-invert 'quote: publishes English alone from the menu \(.*with unsaved text\)'
pnpm test:coverage --coverage.reportOnFailure
```

原交付提交 `d55ab49` 的 [CI verify](https://github.com/hiyenwong/yyh/actions/runs/52621300738)
已经成功：573 passed / 7 skipped，lint、typecheck、coverage、build 均通过；
PR 部署步骤按规则跳过。这不能替代 695 合入后的复核。

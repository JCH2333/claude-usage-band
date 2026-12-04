# 贡献指南

欢迎 PR 和 Issue。

## 提 Issue

* **Bug**：说明 Claude Code 版本（`claude --version`）、操作系统、这一行实际显示的内容与期望内容
* **功能建议**：说明想解决什么问题，而不只是「加一个字段」
* 涉及浮窗样式的问题，附一张截图最省事

## 提 PR

1. Fork 并从 `main` 切分支
2. 改 `hooks/usage-band.mjs`（单文件，无构建步骤）
3. 跑通三项：

   ```bash
   claude plugin validate . --strict
   claude plugin test .
   node tests/sample.mjs
   ```

4. 新增指标请同时补测试，说明口径（是会话累计还是单次瞬时）
5. 提交信息写清「改了什么、为什么」

## 代码约定

* 单文件、无构建、无依赖：引擎直接加载 `.mjs`
* 所有钩子必须原样透传事件（`return next(e)`）
* 浮窗内容要按 `floatRows` 预算裁剪，否则会被引擎从顶端裁掉
* UI 文案用中文，字段名用通用缩写

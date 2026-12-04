## 改了什么

<!-- 一两句话说清 -->

## 为什么

<!-- 解决什么问题，关联的 issue 编号 -->

## 自查

- [ ] `claude plugin validate . --strict` 通过
- [ ] `claude plugin test .` 全部通过
- [ ] `node tests/sample.mjs` 输出符合预期
- [ ] 新增指标补了测试，并说明了口径（会话累计 / 单次瞬时）
- [ ] 所有钩子仍然原样透传事件（`return next(e)`）
- [ ] 浮窗内容仍按 `floatRows` 预算裁剪

# Usage Band 用量条

Claude Code 提示框正下方居中一行朴素数字，点任意数字，在提示框上方浮出明细卡片。

```text
tok/s 484 · token总量 243k · 缓存率 99% · 缓存时间 51m · 首字延迟 74ms
```

无颜色、无图标、无进度条、无边框，只有数字本身。字段名保留通用缩写，说明文字用中文；数值单位用 `k`/`M`/`ms`/`m`。宽度不够时按优先级丢值（先 `缓存时间`，再 `首字延迟`，再 `tok/s`），绝不换行。

| 字段 | 含义 |
| :- | :- |
| `tok/s` | **会话平均**输出速度：累计 output tokens ÷ 累计生成时长（首字到末字）。正在生成时临时显示 `~` 开头的实时值，生成结束回到平均值。口径与 ccusage / ccstatusline 等一致——不显示「上一次请求」的瞬时值，避免读数因单次抖动而跳。 |
| `token总量` | 本会话处理过的全部 token：未命中输入 + 缓存命中输入 + 写入缓存 + 输出，主对话与子代理合计。 |
| `缓存率` | 缓存命中率 = `cache_read_input_tokens` ÷ (`cache_read` + `cache_creation` + `input`)。 |
| `缓存时间` | 提示缓存还能热多久，取 `promptCache.expiresAt`；过期显示 `cold`。 |
| `首字延迟` | **会话平均**：所有测到首字的请求取算术平均。从请求发出到回复里第一个正文/思考/工具块。 |

## 点击与浮窗

* **桌面应用**：点数字 → 提示框上方浮出圆角卡片（`BesidePrompt` 里的绝对定位卡片，真正的浮层，不占侧栏、不挤压对话）；再点同一个数字收起。
* **终端**：点数字 → 打开 `Pane` 面板（终端没有浮层，面板是它唯一的窗口）。
* **`/usage-band`**：打开总览；`/usage-band rate|tokens|cache|warm|ttft` 直接展开某一项。

按 `Esc` 或卡片里的"关闭"都能收起。

## 位置与配置

默认在提示框正下方（接管 `PromptHint` 整行，所以能点）。桌面端若该行不吃点击，可在 `/config` 把 **这一行的位置** 改成 `above`，改为画在提示框上方的横带里（`AbovePrompt`）。

## 读取与存储

不发网络请求、不读文件、不收集任何个人信息。只读引擎自己的数字（`$.session.usage()`、每次 `turn.step` 的用量、事件时间），并在插件自己的 store 里按会话保存四个 token 计数、最近 40 次请求的数值和缓存写入次数。所有钩子都原样透传事件。

## 安装

```text
/plugin marketplace add <本仓库路径>
/plugin install usage-band@usage-band-local
```

单次试用：`claude --plugin-dir <本目录>`。浮窗需要 Claude Code 2.1.331+；2.1.287+ 可用提示行与 `Pane`。

## 测试

```bash
claude plugin test .     # 引擎自带套件，10 个用例，不需要会话和网络
node tests/sample.mjs    # 打印三种宽度下的一行，和每种浮窗的实际内容
```

## 许可

MIT。写法参考过 Token Weather Usage（Apache-2.0）与官方 theme-examples，未复制代码。
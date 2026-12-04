# Usage Band 用量条

Claude Code 提示框正下方居中一行朴素数字，点任意一个数字，在提示框上方浮出明细卡片。

```text
tok/s 482 · tok 243k · cache 99% · warm 51m · ttft 67ms
```

无颜色、无图标、无进度条、无边框，只有数字本身；数值单位用 `k`/`M`/`ms`/`m`，字段名保留 `tok/s`、`tok`、`cache`、`warm`、`ttft` 这些通用缩写。宽度不够时按优先级丢值（先 `warm`，再 `ttft`，再 `tok/s`），绝不换行。

| 字段 | 含义 |
| :- | :- |
| `tok/s` | 每秒输出 token。已完成的请求用 API 报的 output tokens ÷ 首字到末字的时长；流式中前面带 `~`，按字符估算。跨度不足 0.2 秒显示 `--`。 |
| `tok` | 本会话处理过的全部 token：未命中输入 + 缓存命中输入 + 写入缓存 + 输出，主对话与子代理合计。 |
| `cache` | 缓存命中率 = `cache_read_input_tokens` ÷ (`cache_read` + `cache_creation` + `input`)。 |
| `warm` | 提示缓存还能热多久，取 `promptCache.expiresAt`；过期显示 `cold`。 |
| `ttft` | 首字延迟：从请求发出到回复里第一个正文/思考/工具块。 |

## 点击与浮窗

* **桌面应用**：点数字 → 提示框上方浮出圆角卡片（`BesidePrompt` 里的绝对定位卡片，真正的浮层，不占侧栏、不挤压对话）；再点同一个数字收起。
* **终端**：点数字 → 打开 `Pane` 面板（终端没有浮层，面板是它唯一的窗口）。
* **`/usage-band`**：打开总览；`/usage-band rate|tokens|cache|warm|ttft` 直接展开某一项。

按 `Esc` 或卡片里的“关闭”都能收起。

## 位置与配置

默认在提示框正下方（接管 `PromptHint` 整行，所以能点）。桌面端若该行不吃点击，可在 `/config` 把 **Where the band sits** 改成 `above`，改为画在提示框上方的横带里（`AbovePrompt`）。

## 读取与存储

不发网络请求、不读文件、不收集任何个人信息。只读引擎自己的数字（`$.session.usage()`、每次 `turn.step` 的用量、事件时间），并在插件自己的 store 里按会话保存四个 token 计数、最近 40 次请求的数值和缓存写入次数。所有钩子都原样透传事件。

## 安装

```text
/plugin marketplace add <本仓库路径>
/plugin install usage-band@usage-band-local
```

单次试用：`claude --plugin-dir <本目录>`。需要 Claude Code 2.1.331+（`BesidePrompt` 浮窗）；2.1.287+ 可用提示行与 `Pane`。

## 测试

```bash
claude plugin test .     # 引擎自带套件，10 个用例，不需要会话和网络
node tests/sample.mjs    # 打印三种宽度下的一行，和每种浮窗的实际内容
```

## 许可

MIT。写法参考过 Token Weather Usage（Apache-2.0）与官方 theme-examples，未复制代码。

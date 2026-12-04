# Usage Band — 用量条

> Claude Code 桌面端 / 终端里，提示框正下方一行朴素的中文数字。点一下，浮出明细。

```text
tok/s 495 · token总量 243k · 缓存率 99% · 缓存时间 51m · 首字延迟 65ms
```

无颜色、无图标、无进度条、无边框，只有数字本身。字段名保留通用缩写（`tok/s`、`ttft`、`cache`），说明文字全中文，数值单位用 `k` / `M` / `ms` / `m`。

---

## 特性

| | |
| :- | :- |
| **五个核心指标** | 输出速度、会话总 token、缓存命中率、缓存剩余时间、首字延迟 |
| **点击出浮窗** | 桌面端点数字 → 提示框上方浮起不透明卡片；再点收起。不占侧栏、不挤压对话 |
| **会话平均值口径** | `tok/s` 与 `首字延迟` 显示会话累计平均，而不是被单次请求带跳的瞬时值 |
| **重启后保留** | 关掉应用重开、`/resume` 回来，累计量与**缓存到期时刻**都接着算 |
| **自适应宽度** | 窗口变窄按优先级丢值（`缓存时间` → `首字延迟` → `tok/s`），绝不换行 |
| **零网络** | 不发请求、不读文件、不收集任何个人信息 |

## 指标口径

| 字段 | 含义 |
| :- | :- |
| `tok/s` | **会话平均**输出速度 = 累计 output tokens ÷ 累计生成时长（首字到末字）。正在生成时临时显示 `~` 开头的实时值，结束后回到平均值。 |
| `token总量` | 本会话处理过的全部 token：未命中输入 + 缓存命中输入 + 写入缓存 + 输出，主对话与子代理合计。 |
| `缓存率` | 缓存命中率 = `cache_read_input_tokens` ÷ (`cache_read` + `cache_creation` + `input`)。 |
| `缓存时间` | 提示缓存还能热多久。取引擎的 `promptCache.expiresAt`（绝对时刻），过期显示 `cold`。 |
| `首字延迟` | **会话平均**首字延迟。从请求发出到回复里第一个正文 / 思考 / 工具块。 |

为什么用平均值：单次请求的速度受输出长度、思考量、工具调用影响极大，逐次跳变读不出「这个会话到底快不快」。ccusage、ccstatusline 这类成熟工具同样用累计口径。

## 安装

### 方式一：作为本地插件加载（最快）

```bash
git clone https://github.com/JCH2333/claude-usage-band.git
claude --plugin-dir ./claude-usage-band
```

### 方式二：装进每一个会话

本仓库自带一个单插件 marketplace：

```text
/plugin marketplace add <仓库路径或用 owner/repo>
/plugin install usage-band@usage-band-local
```

装好后 `/reload-plugins` 生效（拷贝安装不会热加载）。

**版本要求**：浮窗用 `BesidePrompt`，需要 Claude Code **2.1.331+**；提示行与终端面板 2.1.287+ 即可。

## 使用

* **点数字** → 打开该项明细；再点同一个数字 → 收起
* **`/usage-band`** → 总览
* **`/usage-band rate|tokens|cache|warm|ttft`** → 直接展开某一项
* **`Esc`** 或浮窗里的「关闭」→ 收起

终端没有浮层，点数字会改用 `Pane` 面板显示同样的内容。

## 配置

在 `/config` 里可以改：

| 选项 | 说明 |
| :- | :- |
| **这一行的位置** | `below`（默认，提示框正下方）或 `above`（提示框上方横带，若你的环境里提示行不吃点击） |

## 数据与隐私

* 只读引擎自己的数字：`$.session.usage()`、每次 `turn.step` 的用量、事件时间戳
* 全部钩子都原样透传事件，不修改引擎的行为
* 数据存在插件自己的 store（`~/.claude/plugins/...`），**按会话 id 分键**
* 关闭应用时强制落盘一次；重启后按绝对时间戳恢复缓存倒计时

## 开发

```bash
claude plugin test .     # 引擎自带测试套件，15 个用例，无需会话/登录/网络
node tests/sample.mjs    # 打印三种窗口宽度下的一行，以及每种浮窗的真实内容
claude plugin validate . --strict
```

改动主要在 `hooks/usage-band.mjs`（单文件，无构建步骤，引擎直接加载 `.mjs`）。

## 致谢

写法参考过 [Token Weather Usage](https://github.com/augiefra/claude-mods)（Apache-2.0）与官方 `theme-examples`，未复制任何代码。上游参考副本保留在 `docs/upstream/` 以便对照，其许可证单独存放。

## 许可

[MIT](LICENSE)

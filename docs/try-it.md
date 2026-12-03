# Trying it after the restart

Nothing here touches the running Claude Code session: no network, no restart, no settings change. Do these once you are ready to restart.

## Load it for one session (safest)

```bash
claude --plugin-dir "F:/我的世界动画/AI项目/DSH插件/claude-usage-band"
```

The line draws under the prompt at the first turn. `/usage-band` opens the overview pane.

## Install it for every session

The folder is also a one-plugin marketplace, so two lines do it:

```text
/plugin marketplace add F:/我的世界动画/AI项目/DSH插件/claude-usage-band
/plugin install usage-band@usage-band-local
```

Restart once after this, then the line is there from the next session on. To take it out: `/plugin uninstall usage-band`, or set `"usage-band@usage-band-local": false` under `enabledPlugins` in `~/.claude/settings.json`.

## If the line under the prompt does not take presses

In `/config`, set **Where the band sits** to `above`: the same line then draws its own row in the band over the prompt, where presses are the band's own (click the row first, or press `ctrl+x tab`). **Keep the engine hint** turns the `? for shortcuts` tail off.

## What to look at on the first turn

1. Under the prompt: `tok/s --  |  tok 0  |  cache --  |  warm …  |  ttft --` before any request; the numbers fill in after the first answer.
2. Press `tok`: the pane should list uncached input, cache reads, cache writes and output, and the main/subagent split.
3. Press `warm`: time left, the expiry clock, the TTL the engine reported (`1 hour` on a subscription).
4. Narrow the window: the line drops `warm`, then `ttft`, then `tok/s`, and never wraps.

## Checks that run without a session

```bash
claude plugin validate . --strict     # manifest, hooks module, every call it makes
claude plugin test .                  # 11 tests on the engine's own kit
node tests/harness.mjs                # 16 checks against a fake engine
node tests/sample.mjs                 # print the row at three widths
```

`claude plugin test` comes with 2.1.317 or later; the CLI installed with npm here is 2.1.238 and has no `test` subcommand, so the copy inside the Desktop app was used:

```bash
"/c/Users/Administrator/AppData/Local/Claude-3p/claude-code/2.1.317/a33aa5518497/claude.exe" plugin test .
```

## Reading the numbers

* **tok/s** is the last request's API output tokens over its generating span (first token to last). While a request streams, the row shows `~` and counts characters instead, about 3.7 to a token.
* **tok** is this mod's own total over `turn.step` results; the engine's `context.tokens` is only the last prompt, so it cannot answer a session total.
* **cache** is cache reads over all input, both for the session and, in the pane, for the last request.
* **warm** comes from `promptCache.expiresAt`; every request pushes it back, a model change or a compaction drops it.
* **ttft** is measured in the hook: from the request leaving to the first `text`, `thinking` or `tool` chunk.
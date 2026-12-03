# Usage Band

One plain line of numbers under the prompt in Claude Code, and the figures behind each of them one press away.

```text
tok/s 41.5  |  tok 1.24M  |  cache 96%  |  warm 51m  |  ttft 1.3s
```

No color, no icon, no bar, no box: five values in the engine's own font. A value that cannot be read yet shows `--`, and a narrow row drops the least important value rather than wrapping:

```text
120 cols   tok/s 41.5  |  tok 1.24M  |  cache 96%  |  warm 51m  |  ttft 1.3s   ? for shortcuts
 80 cols   tok/s 41.5  |  tok 1.24M  |  cache 96%  |  warm 51m  |  ttft 1.3s
 50 cols   tok/s 41.5  |  tok 1.24M  |  cache 96%  |  ttft 1.3s
```

| Value | What it is |
| :- | :- |
| `tok/s` | Output tokens per second. A finished request counts its API token count over the time from its first token to its last; while one is streaming the value carries `~` and counts text characters as they arrive. A span under 0.2 s shows `--` instead of a meaningless number. |
| `tok` | Every token the session has handled: uncached input, cache reads, cache writes and output, main conversation and subagents together. |
| `cache` | The share of that input the prompt cache served, from the API's own `cache_read_input_tokens` against `cache_read + cache_creation + input`. |
| `warm` | How long the prompt cache stays warm, from the engine's `promptCache.expiresAt`; `cold` once it has lapsed. |
| `ttft` | First-token latency: from the request leaving the app to the first text, thinking or tool block of the reply. |

## The detail pane

Press a value and the pane opens on it. `/usage-band` opens an overview of all five; `/usage-band warm` (or `rate`, `tokens`, `cache`, `ttft`) opens that value alone. Each pane holds plain label/value rows: this request against the session, the token split by cache and by main thread against subagents, the last miss and the TTL, the average and fastest first token, and the last six requests.

## Where the line sits

By default, under the prompt: the mod draws the hint line itself, so its values take presses, and keeps the engine's own hint (`? for shortcuts`) dim at the right when the row has room. A row too narrow drops the least important value first (`warm`, then `ttft`, then `tok/s`) so the numbers that matter never scroll off.

If the hint line under the prompt does not take presses in your app, set **Where the band sits** to `above` in `/config`: the same line then draws its own row in the band over the prompt. **Keep the engine hint** turns the `? for shortcuts` tail off.

## What it reads and what it stores

No network requests, no files read, no personal data collected. The mod reads the engine's own figures — `$.session.usage()` (context, prompt cache), each request's reported usage on `turn.step`, and the event's timing — and stores, in the plugin's own store, four token counters, the last forty requests' numbers and the count of cache writes, under one key per session. It changes nothing the engine sends or draws beyond the one row it draws.

Every hook passes its event on unchanged; the only things it does are its own drawings, the pane it opens and the `/usage-band` command.

## Install

```bash
claude --plugin-dir /path/to/claude-usage-band
```

For a permanent install, the folder carries a one-plugin marketplace (`.claude-plugin/marketplace.json`). Point Claude Code at it once, then install by name:

```text
/plugin marketplace add /path/to/claude-usage-band
/plugin install usage-band@usage-band-local
```

On Claude Code 2.1.275 or later, one line from a hosted repository does both steps: `/plugin install usage-band --marketplace <owner>/<repo>`.

Needs Claude Code 2.1.287 or later: the `PromptHint`, `AbovePrompt` and `Pane` render sites, and the `promptCache` figures on `$.session.usage()`.

## Tests

```bash
claude plugin test .        # the engine's own kit: 9 tests, no session, no network
node tests/harness.mjs      # a second, plain-node read of the same figures
```

## License and credits

MIT. Written from scratch; the shape of the `ui.render` hooks and the element table came from reading [Token Weather Usage](https://github.com/augiefra/claude-mods) (Apache-2.0) and Anthropic's `theme-examples` mod. No code is copied from either.
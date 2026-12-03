# Research notes: what this mod is built on

Read before writing a line of code; kept so the next change starts from the same ground.

## The mod this replaces

**Token Weather Usage** — `augiefra/claude-mods`, `plugins/token-weather-usage`, version 3.20.0, Apache-2.0.
One band above the prompt: context tokens with a weather glyph, a bar per recent prompt, the 5-hour and 7-day limits against the clock, the prompt cache with the time left, the session cost in dollars, the subagents running, and a GO pill. Labels in English, French or Russian. About 2,000 lines in one `hooks/token-weather-usage.mjs` plus 1,600 lines of tests.

What it draws, in its own words, on the desktop surface (`drawLine`, line 1693):

* tinted, outlined pills, each a hover scope with an absolutely positioned card;
* drawn gauges in SVG, character gauges in the terminal, with a hatched gap against elapsed time;
* weather "forecast" words for the context fill;
* dollars, from a dated list-price table, against limits the person cannot spend in a subscription.

Why it was replaced: the band is dense, colored, English-only in its failure modes (the language falls back to `en` unless `LC_ALL` starts with `fr` or `ru`), and most of it either duplicates `/context` and `/cost` or reports figures a subscription does not bill. The four figures worth a glance — speed, tokens, cache hit rate, cache lifetime, first-token latency — were buried in it, and none of them existed as a first-class figure.

Ideas kept from it: one line, cheap redraws driven by `$.ui.invalidate`, the cache countdown read from `promptCache.expiresAt`, and folding the engine's own hint into the drawn tree. Nothing of its code or its pill/card styling was copied.

## The engine surface this mod uses

From `code.claude.com/docs/en/plugins/mods/*` and the shipped type declarations (`mods/types/claude-code.d.ts`, 24,000 lines):

| Piece | What it gives |
| :- | :- |
| `ui.render` + `{ component: 'PromptHint' }` | The dim hint line under the prompt. A hook returns a tree in its place, or rewrites `hint`/`tail`. Raised on terminal, desktop and mobile. |
| `ui.render` + `{ component: 'AbovePrompt' }` | One row of the band over the prompt, asked once per plugin. `bodyColumns` is the width to draw to; `hasSurvey` says a survey holds the band. |
| `ui.render` + `{ component: 'Pane' }` | The framed region `$.ui.open({ id })` opened; `requestId` is that id, `bodyColumns` the width. |
| `Button` | Every surface draws it; a press raises `ui.press` (`e.element` = its `key`) and then runs its `onPress` in the plugin's own environment. `plain: true` drops the brackets; `dimColor` keeps it quiet. |
| `turn.step` (streaming) | One model request. The chunks arrive as `text`, `thinking`, `tool`, `input`, `stop`, `engine`; the result carries `usage` (`input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`, `model`), `stopReason` and `toolUses`. `e.agentId` names a subagent's request. |
| `$.session.usage()` | `startedAt`, `context { tokens, window, percent }`, `rateLimits`, `cost { usd }`, `promptCache { isWarm, expiresAt, ttl, lastMissCauses, recacheTokens }`. |
| `session.measure` | The same figures as they change, with `changed`: `context`, `rateLimits`, `cost`, `promptCache`. |
| `$.store` | 4 MiB of JSON, one key per session here. |
| `$.ui.invalidate('ui.render')` | Throttled to 10 a second (30 in fullscreen for the visible band and the hint line); calls closer together are coalesced. |
| `claude plugin test <dir>` | The engine's own kit: fires events, stubs the answers, mounts a component on a named surface's element table, presses Buttons. No session, sign-in or network. Needs 2.1.317 or later of the CLI that ships inside the Desktop app. |

## What each figure means, exactly

* **tok/s**: `output_tokens` over the time from the request's first content block to its last, per request. The engine reports no per-block timing, so a finished request divides the API's own count by the wall time the hook measured; a request still streaming divides characters typed so far (about 3.7 characters a token in English) by the time since its first block, and is marked `~`.
* **tok**: the sum of every request's four token counts, main conversation and subagents together, kept by this mod from `turn.step`. The engine's own `context.tokens` is only the last request's prompt, not a session total, so it cannot answer this.
* **cache**: `cache_read_input_tokens` divided by `cache_read + cache_creation + input`, both for the session and for the last request.
* **warm**: `promptCache.expiresAt - now`, with `ttl` (`1h` on a subscription, `5m` on an API key) shown in the pane, and `cold` once `isWarm` is false or the time has passed.
* **ttft**: the hook's own clock at the request going out, against the first `text`, `thinking` or `tool` chunk coming back.

## Ideas taken from elsewhere

* **statusline** (`customize your status line`): the engine's own answer to "put figures under the prompt" reads a JSON object on stdin and prints one line with ANSI. It cannot take presses. Its figures — `context_window`, `cost`, `prompt_cache` — are the same ones read here through `$.session.usage()`.
* **`/context`** and **`/cost`**: the engine's own detail views; the pane here is the same idea at one press instead of one command, and no dollars.
* **usage-meter** (HolyGrail) and **prompt-cache-control** (Daniel San): gauge and cache-expiry vocabulary Token Weather already borrowed; not used here.
* The official **theme-examples** and **code-modernization** mods: the only shipped examples of `on('ui.render', { component })`, `$.ui.resolve(e)`, `$.ui.invalidate`, hover cards and buttons in a band. Read for the shape of a hook, not copied.

// Usage Band: one plain line of numbers under the prompt.
//
//   tok/s 41.5 | 1.24M tok | 96% cache | 51m warm | 1.3s ttft
//
// Each value is plain text; a press on one opens "Usage detail", a pane with the
// figures behind that value. No color, no icon, no bar: the numbers alone, set in
// the engine's own font.
//
// Written from scratch after reading two mods for the shape of a ui.render hook,
// $.ui.resolve and $.ui.invalidate: Token Weather Usage (augiefra/claude-mods,
// Apache-2.0) and the official theme-examples mod. No code is copied from either.

const PANE = 'usage-band'
const PANE_TITLE = 'Usage detail'
const PANE_ROWS = 22
const STORE_PREFIX = 'usage-band:session:'
const HISTORY = 40
const TICK_MS = 1000
const SAVE_EVERY_MS = 4000
const METRICS = ['rate', 'tokens', 'cache', 'warm', 'ttft']

let position = 'below'
let keepHint = true

let cache = null
let context = null
let st = null
let ticker = null
let paneMetric = null
let lastSig = ''
let lastColumns = 100

function blankState(startedAt) {
  return {
    id: '',
    startedAt: startedAt || Date.now(),
    savedAt: 0,
    total: { input: 0, read: 0, write: 0, output: 0 },
    main: { input: 0, read: 0, write: 0, output: 0 },
    agents: 0,
    steps: [],
    rate: null,
    ttft: null,
    live: null,
    compactedAt: 0,
    rewrites: 0,
  }
}

// ---------- Formats ----------

function number(n) {
  var v = Math.round(Number(n) || 0)
  var s = String(Math.abs(v))
  var out = ''
  while (s.length > 3) {
    out = ',' + s.slice(-3) + out
    s = s.slice(0, -3)
  }
  return (v < 0 ? '-' : '') + s + out
}

// 940, 12.4k, 1.24M: short enough for one line, exact enough to read.
function short(n) {
  if (!Number.isFinite(n) || n < 0) return '0'
  if (n < 1000) return String(Math.round(n))
  if (n < 10000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  if (n < 1e6) return Math.round(n / 1000) + 'k'
  if (n < 1e7) return (n / 1e6).toFixed(2).replace(/0$/, '').replace(/\.$/, '') + 'M'
  return Math.round(n / 1e6) + 'M'
}

function rateText(v) {
  if (!Number.isFinite(v) || v <= 0) return '--'
  if (v < 10) return v.toFixed(1)
  return String(Math.round(v))
}

function msText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '--'
  if (ms < 1000) return Math.round(ms) + 'ms'
  if (ms < 10000) return (ms / 1000).toFixed(1) + 's'
  return Math.round(ms / 1000) + 's'
}

// 51m, 4m12s, 38s, or cold.
function warmText(nowMs) {
  if (!cache || cache.expiresAt === undefined || cache.expiresAt === null) return '--'
  if (cache.isWarm === false) return 'cold'
  var left = cache.expiresAt - nowMs
  if (!(left > 0)) return 'cold'
  var s = Math.ceil(left / 1000)
  if (s < 60) return s + 's'
  var m = Math.floor(s / 60)
  if (m < 60) return s % 60 === 0 ? m + 'm' : m + 'm' + (s % 60) + 's'
  var h = Math.floor(m / 60)
  return h + 'h' + (m % 60) + 'm'
}

function clockTime(ms) {
  var d = new Date(ms)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

// The share of this session's input tokens the prompt cache served, 0-100.
function hitRate() {
  if (!st) return null
  var t = st.total
  var asked = t.read + t.write + t.input
  if (!(asked > 0)) return null
  return (t.read / asked) * 100
}

function hitText() {
  var v = hitRate()
  if (v === null) return '--'
  if (v >= 99.95) return '100%'
  if (v >= 10) return v.toFixed(0) + '%'
  return v.toFixed(1) + '%'
}

function busy() {
  return !!(st && st.live)
}

// Output tokens per second: the last finished request, or the one in flight.
function liveRate() {
  if (!st) return null
  if (st.live) {
    var from = st.live.firstAt || st.live.startedAt
    var elapsed = (Date.now() - from) / 1000
    if (elapsed < 0.4) return null
    return st.live.chars / 3.7 / elapsed
  }
  return st.rate
}

function ttftValue() {
  if (!st) return null
  if (st.live && st.live.firstAt) return st.live.firstAt - st.live.startedAt
  return st.ttft
}

// ---------- One line ----------

// The values, in drawing order. A lower priority is dropped first when the row
// is too narrow, so ttft goes, then warm, then tok/s.
function segments() {
  var parts = []
  parts.push({ key: 'rate', label: 'tok/s', value: (busy() ? '~' : '') + rateText(liveRate()), priority: 3 })
  parts.push({ key: 'tokens', label: 'tok', value: short(st ? st.total.input + st.total.read + st.total.write + st.total.output : 0), priority: 5 })
  parts.push({ key: 'cache', label: 'cache', value: hitText(), priority: 4 })
  parts.push({ key: 'warm', label: 'warm', value: warmText(Date.now()), priority: 1 })
  var ttft = ttftValue()
  parts.push({ key: 'ttft', label: 'ttft', value: ttft === null ? '--' : msText(ttft), priority: 2 })
  return parts
}

function segText(p) {
  return p.label + ' ' + p.value
}

function joinSegs(parts, sep) {
  var out = ''
  for (var i = 0; i < parts.length; i++) out += (i ? sep : '') + segText(parts[i])
  return out
}

// Every figure the line can show, so a redraw follows a real change and not the clock.
function lineSignature(columns) {
  return joinSegs(fit(segments(), columns, '  |  '), '  |  ')
}

function fit(parts, columns, sep) {
  var kept = parts.slice()
  while (kept.length > 1 && joinSegs(kept, sep).length > columns) {
    var worst = 0
    for (var i = 1; i < kept.length; i++) if (kept[i].priority < kept[worst].priority) worst = i
    kept.splice(worst, 1)
  }
  return kept
}

// One request's row: output tokens, the generating span, the speed it gives, the
// first token, and the whole request. A column with no figure shows "--".
function stepLine(step, n) {
  var rate = step.rate === null || step.rate === undefined ? '--' : rateText(step.rate) + ' tok/s'
  var ttft = step.ttftMs === null || step.ttftMs === undefined ? '--' : msText(step.ttftMs)
  var gen = step.genMs === null || step.genMs === undefined ? '--' : msText(step.genMs)
  var wall = step.wallMs === null || step.wallMs === undefined ? '--' : msText(step.wallMs)
  var out = step.usage ? number(step.usage.output) : '--'
  return '#' + n + '   ' + out + ' out   ' + gen + ' gen   ' + rate + '   ttft ' + ttft + '   ' + wall + ' all'
}

function recentSteps(limit) {
  if (!st || !st.steps.length) return []
  return st.steps.slice(-limit).reverse()
}

function missText() {
  var causes = cache && cache.lastMissCauses
  if (!causes || causes.length === 0) return 'none recorded'
  var seen = {}
  var out = []
  for (var i = 0; i < causes.length; i++) {
    var c = causes[i]
    var name = typeof c === 'string' ? c : c.kind || c.cause || c.reason || 'unknown'
    if (!seen[name]) {
      seen[name] = true
      out.push(name)
    }
  }
  return out.join(', ')
}

// ---------- The pane behind a number ----------

function detail($, e, metric) {
  var el = $.ui.resolve(e)
  var Box = el.Box
  var Text = el.Text
  var Button = el.Button
  var now = Date.now()
  var titles = {
    overview: 'everything at a glance',
    rate: 'tokens per second',
    tokens: 'session tokens',
    cache: 'prompt cache',
    warm: 'cache lifetime',
    ttft: 'first-token latency',
  }
  // Keys are counted, not derived: two rows may say the same words.
  var n = 0
  var seq = function (prefix) {
    n += 1
    return prefix + n
  }
  function head(text) {
    return Text({ key: seq('h'), children: text, bold: true })
  }
  function row(label, value, dim) {
    // One column for every label, two spaces of gutter: a table, not a list.
    var pad = '                            '
    var gutter = Math.max(1, 28 - label.length)
    return Text({ key: seq('r'), children: label + pad.slice(0, gutter) + value, dimColor: dim === true })
  }
  function blank() {
    return Text({ key: seq('b'), children: ' ' })
  }
  function note(text) {
    return Text({ key: seq('n'), children: text, dimColor: true })
  }

  var t = st ? st.total : { input: 0, read: 0, write: 0, output: 0 }
  var m = st ? st.main : t
  var kids = []
  kids.push(Text({ key: 'title', children: PANE_TITLE + ' - ' + (titles[metric] || 'usage'), bold: true }))
  kids.push(blank())

  if (metric === 'overview') {
    kids.push(head('the line'))
    kids.push(row('speed', busy() ? '~' + rateText(liveRate()) + ' tokens per second (streaming)' : rateText(liveRate()) + ' tokens per second'))
    kids.push(row('tokens', number(t.input + t.read + t.write + t.output) + ' this session'))
    kids.push(row('cache', hitText() + ' of the input served from the prompt cache'))
    kids.push(row('cache left', warmText(now) + (cache && cache.ttl ? ' of a ' + (cache.ttl === '1h' ? '1-hour' : '5-minute') + ' lifetime' : '')))
    kids.push(row('first token', ttftValue() === null ? '--' : msText(ttftValue()) + ' from the request'))
    kids.push(blank())
    kids.push(head('press a value on the line'))
    kids.push(note('tok/s  each request, and its recent ones'))
    kids.push(note('tok    every token, split main against subagents'))
    kids.push(note('cache  hit rate, cache tokens, the last miss'))
    kids.push(note('warm   time left, TTL, what drops the cache'))
    kids.push(note('ttft   first-token latency, average and per request'))
  }

  if (metric === 'rate') {
    var wall = 0
    var gen = 0
    for (var i = 0; i < (st ? st.steps.length : 0); i++) {
      wall += st.steps[i].wallMs || 0
      gen += st.steps[i].genMs || st.steps[i].wallMs || 0
    }
    kids.push(head('now'))
    kids.push(row('speed', busy() ? '~' + rateText(liveRate()) + ' tok/s (streaming)' : rateText(liveRate()) + ' tok/s'))
    kids.push(row('measures', 'output tokens over the time from the first token, per request'))
    kids.push(blank())
    kids.push(head('this session'))
    kids.push(row('output tokens', number(m.output)))
    kids.push(row('time in requests', wall > 0 ? (wall / 1000).toFixed(1) + 's' : '--'))
    kids.push(row('time generating', gen > 0 ? (gen / 1000).toFixed(1) + 's' : '--'))
    kids.push(row('average speed', gen > 0 ? rateText((m.output / gen) * 1000) + ' tok/s' : '--'))
    kids.push(row('average, whole request', wall > 0 ? rateText((m.output / wall) * 1000) + ' tok/s' : '--'))
    kids.push(blank())
    kids.push(head('recent requests'))
    var steps = recentSteps(6)
    for (var j = 0; j < steps.length; j++) kids.push(note(stepLine(steps[j], st.steps.length - j)))
    if (!steps.length) kids.push(note('none yet'))
    kids.push(blank())
    kids.push(note('a finished request counts its API token count over the time from its first'))
    kids.push(note('token to its last; a request still streaming counts characters as they arrive.'))
  }

  if (metric === 'tokens') {
    var sum = t.input + t.read + t.write + t.output
    kids.push(head('every token the engine handled'))
    kids.push(row('total', number(sum) + '  (' + short(sum) + ')'))
    kids.push(row('  uncached input', number(t.input)))
    kids.push(row('  input from cache', number(t.read)))
    kids.push(row('  input written', number(t.write)))
    kids.push(row('  output', number(t.output)))
    kids.push(blank())
    kids.push(head('split'))
    kids.push(row('main conversation', number(m.input + m.read + m.write + m.output)))
    kids.push(row('subagents', number(t.input - m.input + (t.read - m.read) + (t.write - m.write) + (t.output - m.output)) + (st && st.agents ? '  (' + st.agents + ' requests)' : '')))
    kids.push(row('context now', context && Number(context.tokens) ? number(context.tokens) + (context.window ? ' of ' + short(context.window) + ' (' + Math.round((100 * context.tokens) / context.window) + '%)' : '') : '--'))
    kids.push(blank())
    kids.push(note('cache reads bill at a tenth of the input price, cache writes at a quarter more;'))
    kids.push(note('the total here counts tokens, not dollars.'))
  }

  if (metric === 'cache') {
    var last = st && st.steps.length ? st.steps[st.steps.length - 1] : null
    var lastPct = '--'
    if (last && last.usage) {
      var asked = (last.usage.read || 0) + (last.usage.write || 0) + (last.usage.input || 0)
      if (asked > 0) lastPct = ((last.usage.read / asked) * 100).toFixed(1) + '%'
    }
    kids.push(head('hit rate'))
    kids.push(row('this session', hitText()))
    kids.push(row('last request', lastPct))
    kids.push(row('cache writes', String(st ? st.rewrites : 0)))
    kids.push(blank())
    kids.push(head('tokens'))
    kids.push(row('served from cache', number(t.read)))
    kids.push(row('written to cache', number(t.write)))
    kids.push(row('uncached input', number(t.input)))
    kids.push(blank())
    kids.push(head('state'))
    kids.push(row('warm now', cache ? (cache.isWarm ? 'yes' : 'no') : '--'))
    kids.push(row('last miss', missText()))
    kids.push(note('below 90%: the request prefix is being written again, at full price.'))
  }

  if (metric === 'warm') {
    kids.push(head('prompt cache'))
    kids.push(row('time left', warmText(now)))
    kids.push(row('expires at', cache && cache.expiresAt ? clockTime(cache.expiresAt) + '   (' + clockTime(now) + ' now)' : '--'))
    kids.push(row('lifetime (ttl)', cache ? (cache.ttl === '1h' ? '1 hour, as a subscription keeps it' : '5 minutes, as an api key keeps it') : '--'))
    kids.push(row('state', cache ? (cache.isWarm ? 'warm' : 'cold') : '--'))
    kids.push(row('tokens to rewrite', cache && cache.recacheTokens ? number(cache.recacheTokens) : '--'))
    if (st && st.compactedAt) kids.push(row('last compact', clockTime(st.compactedAt)))
    kids.push(blank())
    kids.push(head('what keeps it warm'))
    kids.push(note('any request pushes the expiry back; a read costs a tenth of the input price'))
    kids.push(note('a model change drops the cache: the next request writes it again in full'))
    kids.push(note('a compact writes a new, smaller cache'))
  }

  if (metric === 'ttft') {
    var values = []
    for (var k = 0; k < (st ? st.steps.length : 0); k++) {
      if (st.steps[k].ttftMs !== null) values.push(st.steps[k].ttftMs)
    }
    var sum2 = 0
    for (var q = 0; q < values.length; q++) sum2 += values[q]
    kids.push(head('first token'))
    kids.push(row('this request', ttftValue() === null ? '--' : msText(ttftValue()) + (busy() ? '  (in flight)' : '')))
    kids.push(row('average', values.length ? msText(sum2 / values.length) : '--'))
    kids.push(row('fastest', values.length ? msText(Math.min.apply(null, values)) : '--'))
    kids.push(row('slowest', values.length ? msText(Math.max.apply(null, values)) : '--'))
    kids.push(row('measured', String(values.length) + ' requests'))
    kids.push(blank())
    kids.push(head('recent requests'))
    var recent = recentSteps(6)
    for (var w = 0; w < recent.length; w++) kids.push(note(stepLine(recent[w], st.steps.length - w)))
    if (!recent.length) kids.push(note('none yet'))
    kids.push(blank())
    kids.push(note('from the request leaving the app to the first text, thinking or tool block.'))
  }

  kids.push(blank())
  kids.push(
    Box({
      key: 'actions',
      flexDirection: 'row',
      columnGap: 2,
      children: [
        Button({ key: 'close', label: 'Close', hotkey: 'x', onPress: function () { return closePane($) } }),
        Text({ key: 'space', children: '   ' }),
        Text({ key: 'hint', children: 'or type /usage-band rate | tokens | cache | warm | ttft', dimColor: true }),
      ],
    }),
  )
  return Box({ key: 'detail', flexDirection: 'column', children: kids })
}

// ---------- The line itself ----------

function band($, e, columns, trailer) {
  var el = $.ui.resolve(e)
  var Box = el.Box
  var Text = el.Text
  var Button = el.Button
  var sep = '  |  '
  var parts = segments()
  var tail = trailer()
  var kept = fit(parts, Math.max(12, columns), sep)
  var left = columns - joinSegs(kept, sep).length - 3
  if (tail && left < tail.length) tail = ''
  lastColumns = columns
  lastSig = joinSegs(kept, sep)
  var kids = []
  kept.forEach(function (part, i) {
    if (i > 0) kids.push(Text({ key: 'sep' + i, children: sep, dimColor: true }))
    kids.push(
      Button({
        key: part.key,
        label: segText(part),
        plain: true,
        onPress: function () {
          return openPane($, part.key)
        },
      }),
    )
  })
  if (tail) {
    var room = columns - joinSegs(kept, sep).length - 3
    if (room >= 10) {
      kids.push(Text({ key: 'tailsep', children: '   ', dimColor: true }))
      kids.push(Text({ key: 'tail', children: tail, dimColor: true }))
    }
  }
  return Box({ key: 'usage-band', flexDirection: 'row', columnGap: 0, alignItems: 'center', children: kids })
}

async function openPane($, metric) {
  paneMetric = metric
  try {
    await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true, closeOnEscape: true, rows: PANE_ROWS })
  } catch (err) {
    $.ui.toast('usage-band: the detail pane did not open (' + String(err) + ')')
    return
  }
  $.ui.invalidate('ui.render')
}

async function closePane($) {
  try {
    await $.ui.close({ id: PANE })
  } catch (err) {
    return
  }
}

async function save($) {
  if (!st || !st.id) return
  var now = Date.now()
  if (now - st.savedAt < SAVE_EVERY_MS) return
  st.savedAt = now
  try {
    await $.store.set(STORE_PREFIX + st.id, {
      at: now,
      startedAt: st.startedAt,
      total: st.total,
      main: st.main,
      steps: st.steps,
      agents: st.agents,
      rewrites: st.rewrites,
      rate: st.rate,
      ttft: st.ttft,
    })
  } catch (err) {
    return
  }
}

// ---------- The mod ----------


export function register(on, options) {
  function pick(v) {
    return String(v === undefined || v === null ? '' : v).toLowerCase()
  }
  position = pick(options && options.position) === 'above' ? 'above' : 'below'
  keepHint = !(pick(options && options.keepHint) === 'false' || (options && options.keepHint === false))

  on('session.start', async function ($, e, next) {
    if (ticker) ticker.cancel()
    ticker = null
    st = blankState()
    cache = null
    context = null
    paneMetric = null
    lastSig = ''
    try {
      var usage = await $.session.usage()
      if (usage && usage.startedAt) st.startedAt = usage.startedAt
      context = usage && usage.context ? usage.context : null
      cache = usage && usage.promptCache ? usage.promptCache : null
    } catch (err) {
      context = null
    }
    try {
      st.id = await $.session.id()
    } catch (err) {
      st.id = ''
    }
    if (st.id) {
      try {
        var saved = await $.store.get(STORE_PREFIX + st.id)
        // `/clear` keeps the id and starts the figures over: restore only the save
        // that belongs to this start.
        var same = saved && typeof saved === 'object' && (saved.startedAt === undefined || saved.startedAt === st.startedAt)
        if (saved && typeof saved === 'object' && saved.total && same) {
          st.total = {
            input: saved.total.input || 0,
            read: saved.total.read || 0,
            write: saved.total.write || 0,
            output: saved.total.output || 0,
          }
          st.main = {
            input: (saved.main && saved.main.input) || 0,
            read: (saved.main && saved.main.read) || 0,
            write: (saved.main && saved.main.write) || 0,
            output: (saved.main && saved.main.output) || 0,
          }
          st.steps = Array.isArray(saved.steps) ? saved.steps.slice(-HISTORY) : []
          st.agents = saved.agents || 0
          st.rewrites = saved.rewrites || 0
          st.rate = typeof saved.rate === 'number' ? saved.rate : null
          st.ttft = typeof saved.ttft === 'number' ? saved.ttft : null
        }
      } catch (err) {
        st = blankState(st.startedAt)
      }
    }
    try {
      await $.command.register({ name: 'usage-band', description: 'Open the usage detail pane (rate, tokens, cache, warm, ttft)' })
    } catch (err) {
      // A surface that takes no commands still draws the line.
    }
    // Every second: the warm countdown and a streaming request's live speed move.
    // A redraw only when a drawn figure changed, so an idle session stays quiet.
    ticker = $.clock.every(TICK_MS, async function () {
      // Only what the row actually shows: a value dropped for want of width
      // must not wake the redraw every second.
      var sig = lineSignature(lastColumns)
      if (sig !== lastSig) {
        lastSig = sig
        $.ui.invalidate('ui.render')
      }
    })
    $.ui.invalidate('ui.render')
    return next(e)
  })

  on('session.end', async function ($, e, next) {
    if (e.reason === 'prompt_input_exit' || e.reason === 'other') {
      if (ticker) ticker.cancel()
      ticker = null
    }
    return next(e)
  })

  // One model request, streamed: when the first block arrived, how long the
  // request took, and what the API says it cost.
  on('turn.step', async function* ($, e, next) {
    var isMain = e.agentId === undefined
    var startedAt = Date.now()
    if (isMain && st) st.live = { startedAt: startedAt, firstAt: null, chars: 0 }
    var firstAt = null
    var stream = next(e)
    try {
      for await (var chunk of stream) {
        if (chunk && (chunk.kind === 'text' || chunk.kind === 'thinking' || chunk.kind === 'tool')) {
          if (firstAt === null) {
            firstAt = Date.now()
            if (isMain && st && st.live) st.live.firstAt = firstAt
          }
        }
        if (isMain && st && st.live && chunk) {
          if ((chunk.kind === 'text' || chunk.kind === 'thinking') && typeof chunk.text === 'string') {
            st.live.chars += chunk.text.length
          }
        }
        yield chunk
      }
    } catch (err) {
      // A stream cut short: the step still counts what the API reported.
    }
    var result = null
    try {
      result = await stream.result
    } catch (err) {
      result = null
    }
    var endedAt = Date.now()
    var used = result && result.usage ? result.usage : null
    if (st) {
      st.live = null
      if (used) {
        var u = {
          input: used.input_tokens || 0,
          read: used.cache_read_input_tokens || 0,
          write: used.cache_creation_input_tokens || 0,
          output: used.output_tokens || 0,
        }
        st.total.input += u.input
        st.total.read += u.read
        st.total.write += u.write
        st.total.output += u.output
        if (u.write > 0) st.rewrites += 1
        if (isMain) {
          st.main.input += u.input
          st.main.read += u.read
          st.main.write += u.write
          st.main.output += u.output
          var wall = endedAt - startedAt
          var gen = firstAt === null ? wall : endedAt - firstAt
          st.steps.push({
            at: endedAt,
            wallMs: wall,
            genMs: gen,
            ttftMs: firstAt === null ? null : firstAt - startedAt,
            usage: u,
            // A span under a fifth of a second says nothing about speed.
            rate: u.output > 0 && gen >= 200 ? (u.output / gen) * 1000 : null,
            model: used.model || e.model || '',
          })
          if (st.steps.length > HISTORY) st.steps = st.steps.slice(-HISTORY)
          st.rate = st.steps[st.steps.length - 1].rate
          st.ttft = st.steps[st.steps.length - 1].ttftMs
        } else {
          st.agents += 1
        }
      }
    }
    lastSig = lineSignature(lastColumns)
    $.ui.invalidate('ui.render')
    return result
  })

  on('turn.complete', async function ($, e, next) {
    var result = await next(e)
    if (e.agentId === undefined) {
      try {
        var usage = await $.session.usage()
        if (usage && usage.promptCache) cache = usage.promptCache
        if (usage && usage.context) context = usage.context
      } catch (err) {
        context = context
      }
      await save($)
      $.ui.invalidate('ui.render')
    }
    return result
  })

  on('session.measure', async function ($, e, next) {
    if (e.promptCache !== undefined) cache = e.promptCache
    if (e.context) context = e.context
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // A compaction: from now on the next request writes a new, smaller cache.
  // The `.catch` is the fail-open handler a gating hook needs: a throw here must
  // let the compaction through, not swallow the event.
  on('session.compact', async function ($, e, next) {
    var result = await next(e)
    if (e.agentId === undefined && st) {
      st.compactedAt = Date.now()
      $.ui.invalidate('ui.render')
    }
    return result
  }).catch(function ($, e, next) {
    return next.called ? next(e) : undefined
  })

  // /usage-band opens the pane on the value named, or on the whole line.
  on('command.run', { command: 'usage-band' }, async function ($, e) {
    var asked = String(e.args || '').trim().toLowerCase()
    var metric = METRICS.indexOf(asked) >= 0 ? asked : 'overview'
    await openPane($, metric)
    return { text: 'Opened Usage detail.' }
  })

  // Someone closed the pane, by its mark, its Close button or Esc: forget the value
  // it showed. The close itself always goes through.
  on('ui.close', { id: PANE }, async function ($, e, next) {
    paneMetric = null
    $.ui.invalidate('ui.render')
    return next(e)
  }).catch(function ($, e, next) {
    return next.called ? next(e) : undefined
  })

  on('ui.render', { component: 'Pane' }, async function ($, e, next) {
    if (e.requestId !== PANE) return next(e)
    return detail($, e, paneMetric || 'rate')
  })

  on('ui.render', { component: 'AbovePrompt' }, async function ($, e, next) {
    if (position !== 'above') return next(e)
    if (e.props.hasSurvey) return next(e)
    return band($, e, Math.max(24, e.props.bodyColumns || 80), function () { return '' })
  })

  on('ui.render', { component: 'PromptHint' }, async function ($, e, next) {
    if (position !== 'below') return next(e)
    var columns = 80
    if (e.viewport && typeof e.viewport.columns === 'number') columns = e.viewport.columns
    var hint = keepHint && typeof e.props.hint === 'string' ? e.props.hint : ''
    return band($, e, Math.max(24, columns), function () { return hint })
  })
}

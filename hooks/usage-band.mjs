// 用量条（Usage Band）：提示框正下方居中一行朴素的中文数字。
//
//   tok/s 638 · token总量 243k · 缓存率 99% · 缓存时间 51m · 首字延迟 70ms
//
// 每个数字都能点：点一下在提示框上方浮出一张卡片，列出这个数背后的明细；再点一次收起。
// 桌面端用 BesidePrompt 的绝对定位卡片（真正的浮窗，不占侧栏）；终端用 Pane。
// 全中文，无颜色、无图标、无进度条，只有数字本身。

const PANE = 'usage-band'
const PANE_TITLE = '用量明细'
const PANE_ROWS = 22
const STORE_PREFIX = 'usage-band:session:'
const HISTORY = 40
const TICK_MS = 1000
const SAVE_EVERY_MS = 4000
const METRICS = ['rate', 'tokens', 'cache', 'warm', 'ttft']
const CARD_WIDTH = 62

let position = 'below'
let keepHint = true

let cache = null
let context = null
let st = null
let ticker = null
// 浮窗：当前展开的那一项；null 表示收起。
let openMetric = null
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
    // 会话级累加量：平均值由它们相除得出，而不是拿「上一次请求」冒充。
    sumOutput: 0,
    sumGenMs: 0,
    sumWallMs: 0,
    sumTtftMs: 0,
    ttftCount: 0,
    // 最近一次请求的瞬时值，浮窗里单独列。
    rate: null,
    ttft: null,
    live: null,
    compactedAt: 0,
    rewrites: 0,
    // 缓存到期时刻是绝对时间（epoch ms），重启后照旧有效，倒计时接着走。
    cacheExpiresAt: null,
    cacheTtl: null,
  }
}

// ---------- 数字格式 ----------

// 1,234,567：带千分位，用于明细里的精确值。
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

// 一行里放得下的短写法：940、12.4k、1.24M。
function short(n) {
  var v = Number(n)
  if (!Number.isFinite(v) || v < 0) return '0'
  if (v < 1000) return String(Math.round(v))
  if (v < 10000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  if (v < 1e6) return Math.round(v / 1000) + 'k'
  if (v < 1e7) return (v / 1e6).toFixed(2).replace(/0$/, '').replace(/\.$/, '') + 'M'
  return Math.round(v / 1e6) + 'M'
}

// 速率：整数 tok/s。
function rateText(v) {
  if (!Number.isFinite(v) || v <= 0) return '--'
  return String(Math.round(v))
}

// 毫秒到 "70ms / 1.3s / 12s"。
function msText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '--'
  if (ms < 1000) return Math.round(ms) + 'ms'
  if (ms < 10000) return (ms / 1000).toFixed(1) + 's'
  return Math.round(ms / 1000) + 's'
}

// 缓存剩余：51m、4m12s、38s，或 cold。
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

// 本会话输入里，缓存直接命中的比例（0-100）。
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

// 会话平均输出速度：累计输出 token ÷ 累计生成时长（首字到末字）。
// 这样做和 ccusage、ccstatusline 一类工具的口径一致：显示会话的整体表现，
// 而不是被最后一次请求的抖动带跑（一次快、一次慢，读数就跳）。
function avgRate() {
  if (!st || !(st.sumGenMs > 0) || !(st.sumOutput > 0)) return st && st.rate
  return (st.sumOutput / st.sumGenMs) * 1000
}

// 正在流式输出时另给一个瞬时值：字符数按约 3.7 字符/token 折算。
function liveRate() {
  if (st && st.live) {
    var from = st.live.firstAt || st.live.startedAt
    var elapsed = (Date.now() - from) / 1000
    if (elapsed >= 0.4) return st.live.chars / 3.7 / elapsed
  }
  return null
}

// 会话平均首字延迟：所有测到首字的请求取算术平均。
function avgTtft() {
  if (!st) return null
  if (st.ttftCount > 0 && st.sumTtftMs > 0) return st.sumTtftMs / st.ttftCount
  return st.ttft
}

// 这一次（或最近一次）的首字延迟，供浮窗对照。
function ttftValue() {
  if (!st) return null
  if (st.live && st.live.firstAt) return st.live.firstAt - st.live.startedAt
  return st.ttft
}

// ---------- 一行 ----------

// 五个值，按显示顺序。宽度不够时，优先级低的最先被丢掉。
function segments() {
  var parts = []
  // 空闲时给会话平均；正在生成时给实时值（带 ~ 区分）。
  var liveNow = busy() ? liveRate() : null
  parts.push({ key: 'rate', label: 'tok/s', value: liveNow === null ? rateText(avgRate()) : '~' + rateText(liveNow), priority: 3 })
  parts.push({ key: 'tokens', label: 'token总量', value: short(st ? st.total.input + st.total.read + st.total.write + st.total.output : 0), priority: 5 })
  parts.push({ key: 'cache', label: '缓存率', value: hitText(), priority: 4 })
  parts.push({ key: 'warm', label: '缓存时间', value: warmText(Date.now()), priority: 1 })
  parts.push({ key: 'ttft', label: '首字延迟', value: msText(avgTtft()), priority: 2 })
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

// 一行真正显示出来的内容，用来决定要不要重绘（时钟自己走不算变化）。
function lineSignature(columns) {
  return joinSegs(fit(segments(), columns, ' · '), ' · ')
}

// 按显示宽度估算：中文按 2 格，其余按 1 格。
function cellWidth(text) {
  var n = 0
  for (var i = 0; i < text.length; i++) {
    var c = text.charCodeAt(i)
    n += c > 0x2e80 && c < 0xfe30 ? 2 : 1
  }
  return n
}

function fit(parts, columns, sep) {
  var kept = parts.slice()
  while (kept.length > 1 && cellWidth(joinSegs(kept, sep)) > columns) {
    var worst = 0
    for (var i = 1; i < kept.length; i++) if (kept[i].priority < kept[worst].priority) worst = i
    kept.splice(worst, 1)
  }
  return kept
}

// 一次请求一行，压到卡片宽度以内：#40  965 out · 112 tok/s · ttft 1.6s · 7.9s
function stepLine(step, n) {
  var rate = step.rate === null || step.rate === undefined ? '--' : rateText(step.rate) + ' tok/s'
  var ttft = step.ttftMs === null || step.ttftMs === undefined ? '--' : msText(step.ttftMs)
  var gen = step.genMs === null || step.genMs === undefined ? '--' : msText(step.genMs)
  var out = step.usage ? number(step.usage.output) : '--'
  return '#' + n + '  ' + out + ' out · ' + rate + ' · ttft ' + ttft + ' · ' + gen
}

function recentSteps(limit) {
  if (!st || !st.steps.length) return []
  return st.steps.slice(-limit).reverse()
}

function missText() {
  var causes = cache && cache.lastMissCauses
  if (!causes || causes.length === 0) return '无记录'
  var seen = {}
  var out = []
  var names = { model: '换了模型', lapsed: '已过期', prefix: '前缀变了', compaction: '压缩过' }
  for (var i = 0; i < causes.length; i++) {
    var c = causes[i]
    var raw = typeof c === 'string' ? c : c.kind || c.cause || c.reason || '未知'
    var name = names[raw] || raw
    if (!seen[name]) {
      seen[name] = true
      out.push(name)
    }
  }
  return out.join('、')
}

// ---------- 浮窗里的明细 ----------

var TITLES = {
  overview: '全部数据一览',
  rate: 'tok/s',
  tokens: 'token 总量',
  cache: '缓存率',
  warm: '缓存时间',
  ttft: '首字延迟',
}

// 生成明细的行（纯文字，标签列对齐）。
function detailRows(metric, opts) {
  var compact = !!(opts && opts.compact)
  var now = Date.now()
  var t = st ? st.total : { input: 0, read: 0, write: 0, output: 0 }
  var m = st ? st.main : t
  var rows = []

  function head(text) {
    rows.push({ kind: 'head', text: text })
  }
  function row(label, value) {
    rows.push({ kind: 'row', label: label, text: String(value) })
  }
  function note(text) {
    // 浮窗里不放长解释：行数有上限，一多就从顶端被裁。
    if (!compact) rows.push({ kind: 'note', text: text })
  }
  function gap() {
    rows.push({ kind: 'gap', text: '' })
  }

  if (metric === 'overview') {
    head('这一行')
    row('tok/s', (busy() ? '~' : '') + rateText(liveRate()))
    row('token总量', number(t.input + t.read + t.write + t.output))
    row('缓存率', hitText() + ' 的输入由缓存直接给出')
    row('缓存时间', warmText(now) + (cache && cache.ttl ? '（TTL ' + (cache.ttl === '1h' ? '1h' : '5m') + '）' : ''))
    row('首字延迟', ttftValue() === null ? '--' : msText(ttftValue()))
    gap()
    head('点一行里的数字看明细')
    note('tok/s     每次请求的速度，以及最近几次')
    note('token总量 全部 token，主对话与子代理分开')
    note('缓存率    命中率、缓存 token、上次未命中的原因')
    note('缓存时间  还能热多久、有效期、什么会让它失效')
    note('首字延迟  平均、最快、最慢')
  }

  if (metric === 'rate') {
    var wall = 0
    var gen = 0
    for (var i = 0; i < (st ? st.steps.length : 0); i++) {
      wall += st.steps[i].wallMs || 0
      gen += st.steps[i].genMs || st.steps[i].wallMs || 0
    }
    head('会话平均')
    row('速度', rateText(avgRate()) + ' tok/s')
    row('正在生成', busy() ? '~' + rateText(liveRate()) + ' tok/s' : '—')
    row('口径', '累计 output tokens ÷ 累计生成时长')
    gap()
    head('本会话')
    row('output tokens', number(m.output))
    row('生成总时长', st && st.sumGenMs > 0 ? (st.sumGenMs / 1000).toFixed(1) + 's' : '--')
    row('含思考时长', st && st.sumWallMs > 0 ? (st.sumWallMs / 1000).toFixed(1) + 's' : '--')
    row('含等待的平均', st && st.sumWallMs > 0 ? rateText((st.sumOutput / st.sumWallMs) * 1000) + ' tok/s' : '--')
    gap()
    if (compact) {
      head('最近几次（新→旧）')
      var latest = recentSteps(3)
      for (var j2 = 0; j2 < latest.length; j2++) rows.push({ kind: 'note', text: stepLine(latest[j2], st.steps.length - j2) })
      if (!latest.length) rows.push({ kind: 'note', text: '还没有请求' })
    } else {
      head('最近几次（新→旧）')
      var steps = recentSteps(5)
      for (var j = 0; j < steps.length; j++) note(stepLine(steps[j], st.steps.length - j))
      if (!steps.length) note('还没有请求')
    }
  }

  if (metric === 'tokens') {
    var sum = t.input + t.read + t.write + t.output
    head('全部 tokens')
    row('合计', number(sum) + '（' + short(sum) + '）')
    row('  input 未命中', number(t.input))
    row('  input 命中缓存', number(t.read))
    row('  input 写入缓存', number(t.write))
    row('  output', number(t.output))
    gap()
    head('分账')
    row('主对话', number(m.input + m.read + m.write + m.output))
    row('子代理', number(t.input - m.input + (t.read - m.read) + (t.write - m.write) + (t.output - m.output)) + (st && st.agents ? '（' + st.agents + ' 次请求）' : ''))
    row('当前上下文', context && Number(context.tokens) ? number(context.tokens) + (context.window ? ' / ' + short(context.window) + '（' + Math.round((100 * context.tokens) / context.window) + '%）' : '') : '--')
    gap()
    note('cache read 按 input 价的一成计费，cache write 略贵；')
    note('这里数的是 token，不是钱。')
  }

  if (metric === 'cache') {
    var last = st && st.steps.length ? st.steps[st.steps.length - 1] : null
    var lastPct = '--'
    if (last && last.usage) {
      var asked = (last.usage.read || 0) + (last.usage.write || 0) + (last.usage.input || 0)
      if (asked > 0) lastPct = ((last.usage.read / asked) * 100).toFixed(1) + '%'
    }
    head('命中率')
    row('本会话', hitText())
    row('上一次请求', lastPct)
    row('写入缓存次数', String(st ? st.rewrites : 0))
    gap()
    head('tokens')
    row('cache read', number(t.read))
    row('cache write', number(t.write))
    row('input 未命中', number(t.input))
    gap()
    head('状态')
    row('现在是否热', cache ? (cache.isWarm ? '是' : '否') : '--')
    row('上次未命中', missText())
    note('低于 90% 说明前缀正在被整体重写，按全价计。')
  }

  if (metric === 'warm') {
    head('prompt cache')
    row('剩余', warmText(now))
    row('到期时刻', cache && cache.expiresAt ? clockTime(cache.expiresAt) + '（现在 ' + clockTime(now) + '）' : '--')
    row('有效期', cache ? (cache.ttl === '1h' ? '1 小时（订阅默认）' : '5 分钟（API key 默认）') : '--')
    row('状态', cache ? (cache.isWarm ? '热' : '已过期') : '--')
    row('需要重写的 token', cache && cache.recacheTokens ? number(cache.recacheTokens) : '--')
    if (st && st.compactedAt) row('上次压缩', clockTime(st.compactedAt))
    gap()
    head('什么会让它失效')
    note('每次请求都会把到期时间往后推；读一次只按一成价钱算')
    note('换模型会丢掉缓存，下一次请求要整体重写')
    note('压缩会写出一份更小的新缓存')
  }

  if (metric === 'ttft') {
    var values = []
    for (var k = 0; k < (st ? st.steps.length : 0); k++) {
      if (st.steps[k].ttftMs !== null) values.push(st.steps[k].ttftMs)
    }
    var total = 0
    for (var q = 0; q < values.length; q++) total += values[q]
    head('ttft')
    row('会话平均', msText(avgTtft()))
    row('这一次', ttftValue() === null ? '--' : msText(ttftValue()) + (busy() ? '（进行中）' : ''))
    row('次数', String(st ? st.ttftCount : 0))
    row('最快', values.length ? msText(Math.min.apply(null, values)) : '--')
    row('最慢', values.length ? msText(Math.max.apply(null, values)) : '--')
    row('样本数', String(values.length) + ' 次')
    gap()
    if (compact) {
      head('最近几次（新→旧）')
      var latestT = recentSteps(3)
      for (var w2 = 0; w2 < latestT.length; w2++) rows.push({ kind: 'note', text: stepLine(latestT[w2], st.steps.length - w2) })
      if (!latestT.length) rows.push({ kind: 'note', text: '还没有请求' })
    } else {
      head('最近几次（新→旧）')
      var recent = recentSteps(5)
      for (var w = 0; w < recent.length; w++) note(stepLine(recent[w], st.steps.length - w))
      if (!recent.length) note('还没有请求')
    }
    gap()
    note('从请求发出，到回复里第一个正文、思考或工具块出现。')
  }

  return rows
}

// ---------- 画：一行、浮窗、终端面板 ----------

// 标签列宽（按显示格算，中文两格）。
function padLabel(label, width) {
  var w = cellWidth(label)
  var pad = ''
  for (var i = w; i < width; i++) pad += ' '
  return label + pad
}

// 把明细行画成节点。withActions 时补一行关闭按钮（终端面板用）。
function drawRows($, e, rows, opts) {
  var el = $.ui.resolve(e)
  var Box = el.Box
  var Text = el.Text
  var kids = []
  var n = 0
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i]
    n += 1
    if (row.kind === 'gap') {
      kids.push(Text({ key: 'g' + n, children: ' ' }))
    } else if (row.kind === 'head') {
      kids.push(Text({ key: 'h' + n, children: row.text, bold: true }))
    } else if (row.kind === 'row') {
      kids.push(Text({ key: 'r' + n, children: padLabel(row.label, 20) + '  ' + row.text }))
    } else {
      kids.push(Text({ key: 'n' + n, children: row.text, dimColor: true }))
    }
  }
  if (opts && opts.withClose) {
    kids.push(Text({ key: 'gapx', children: ' ' }))
    kids.push(
      Box({
        key: 'actions',
        flexDirection: 'row',
        children: [
          el.Button({ key: 'close', label: '关闭', hotkey: 'x', onPress: function () { return closePane($) } }),
          Text({ key: 'sp', children: '   ' }),
          Text({ key: 'hint', children: '再点一次数字也能收起；也可以 /usage-band 加参数', dimColor: true }),
        ],
      }),
    )
  }
  return kids
}

function repeat(ch, n) {
  var out = ''
  for (var i = 0; i < n; i++) out += ch
  return out
}

// 把明细切成段落：每个 head 开一段，段内是它的行。
function sectionsOf(rows) {
  var sections = []
  var cur = null
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i]
    if (row.kind === 'head') {
      cur = { head: row.text, rows: [] }
      sections.push(cur)
    } else if (row.kind === 'gap') {
      continue
    } else if (cur) {
      cur.rows.push(row)
    } else {
      // 没有段落头的行（老数据）自己开一段，排在最后。
      cur = { head: '', rows: [row] }
      sections.push(cur)
    }
  }
  return sections
}

// 桌面端浮窗：绝对定位的卡片，贴在提示框上方，不占任何布局。
//
// 这个站点能把卡片从顶端裁掉（见 floatRows），而界面字体的行高我们改不了。
// 所以按「成本」排版：边框两行、内边距上下各一行、标题、段间空行都算进行高，
// 剩下的才是能给数据用的行数；不够就从末尾整段丢弃。
//
// 留白优先于信息量：宁可少列两行，也不要挤成一团。
function floatingCard($, e, metric) {
  var el = $.ui.resolve(e)
  var Box = el.Box
  var Text = el.Text
  var kept = sectionsOf(detailRows(metric, { compact: true }))
  var maxCols = typeof e.props.floatColumns === 'number' ? e.props.floatColumns : 0
  var floatRows = typeof e.props.floatRows === 'number' ? e.props.floatRows : 24

  var PAD_Y = 1 // 上下各留一行空白
  var BORDER = 2 // 上下两条边框
  // 可用的内容行数：上限 34（真机常见的浮层高度够放这些），再扣边框与内边距。
  var room = Math.max(3, Math.min(floatRows, 34) - BORDER - PAD_Y * 2)

  var width = Math.min(CARD_WIDTH, Math.max(44, maxCols - 4))
  var right = maxCols > width ? Math.max(0, Math.round((maxCols - width) / 2)) : 0

  // 每段放几行，取决于还剩多少空间：空间充裕就全给，紧张时先压到三行。
  function trimSections(list, perSection) {
    var out = []
    for (var i = 0; i < list.length; i++) {
      out.push({ head: list[i].head, rows: list[i].rows.slice(0, perSection) })
    }
    return out
  }

  function assemble(list) {
    // 标题、空行，然后每段：段标题 + 行，段与段之间一个空行。
    var kids = [Text({ key: 'title', children: PANE_TITLE + ' · ' + (TITLES[metric] || ''), bold: true }), Text({ key: 'tspace', children: ' ' })]
    for (var i = 0; i < list.length; i++) {
      var section = list[i]
      if (i > 0) kids.push(Text({ key: 'g' + i, children: ' ' }))
      // 段标题加一条下划线式的分隔，比空一行省地方，也比纯文字清楚。
      if (section.head) {
        // 分隔线撑到卡片内宽，读起来像一张表而不是一堆字。
        var fill = Math.max(2, width - 4 - cellWidth(section.head) - 3)
        kids.push(Text({ key: 'h' + i, children: '── ' + section.head + ' ' + repeat('-', fill), dimColor: true }))
      }
      for (var j = 0; j < section.rows.length; j++) {
        var row = section.rows[j]
        if (row.kind === 'row') {
          kids.push(Text({ key: 'r' + i + '_' + j, children: padLabel(row.label, 14) + row.text, wrap: 'truncate-end' }))
        } else {
          kids.push(Text({ key: 'n' + i + '_' + j, children: row.text, dimColor: true, wrap: 'truncate-end' }))
        }
      }
    }
    return kids
  }

  // 先按每段 6 行试装（一般等价于全给），装不下再逐档收紧。
  var perSection = 6
  var list = trimSections(kept, perSection)
  var kids = assemble(list)
  while (kids.length > room && perSection > 2) {
    perSection -= 1
    list = trimSections(kept, perSection)
    kids = assemble(list)
  }
  // 整段丢弃：最后一段总是「最近几次」这类可以没有的内容。
  while (kids.length > room && list.length > 1) {
    list.pop()
    kids = assemble(list)
  }
  // 还超就一行一行丢，但标题下的第一段第一行永远留下。
  while (kids.length > room && list.length) {
    var last = list[list.length - 1]
    if (!last || last.rows.length <= 1) {
      if (list.length > 1) list.pop()
      else break
    } else {
      last.rows = last.rows.slice(0, -1)
    }
    kids = assemble(list)
  }
  if (!kids.length) kids = [Text({ key: 'title', children: PANE_TITLE, bold: true })]

  return Box({
    key: 'usage-cell',
    width: 0,
    children: [
      Box({
        key: 'usage-card',
        position: 'absolute',
        anchor: 'above',
        bottom: 1,
        right: right,
        width: width,
        // 主题键 'background' 在这个站点解析不出实体色，浮层就透了过去。
        // 直接给不透明的十六进制：比界面主黑亮一档的中性灰。
        backgroundColor: '#26262b',
        borderStyle: 'round',
        borderColor: '#3a3a41',
        paddingX: 2,
        paddingY: PAD_Y,
        flexDirection: 'column',
        // 关掉这个站点的等宽网格，文字才是界面字体而不是像素格。
        mono: false,
        children: kids,
      }),
    ],
  })
}

// 一行：整行居中，值用纯文字按钮（点击切换浮窗）。
function band($, e, columns) {
  var el = $.ui.resolve(e)
  var Box = el.Box
  var Text = el.Text
  var Button = el.Button
  var sep = ' · '
  var parts = segments()
  var kept = fit(parts, Math.max(12, columns), sep)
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
        dimColor: openMetric !== part.key,
        onPress: function () {
          return toggle($, part.key)
        },
      }),
    )
  })
  return Box({
    key: 'usage-band',
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    children: kids,
  })
}

async function toggle($, metric) {
  if (openMetric === metric) {
    openMetric = null
    try {
      await $.ui.close({ id: PANE })
    } catch (err) {
      // 没开面板，忽略。
    }
    $.ui.invalidate('ui.render')
    return
  }
  openMetric = metric
  try {
    var surface = await $.session.surface()
    if (surface !== 'desktop') {
      await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true, closeOnEscape: true, rows: PANE_ROWS })
    }
  } catch (err) {
    await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true, closeOnEscape: true, rows: PANE_ROWS }).catch(function () {})
  }
  $.ui.invalidate('ui.render')
}

async function closePane($) {
  openMetric = null
  try {
    await $.ui.close({ id: PANE })
  } catch (err) {
    return
  }
  $.ui.invalidate('ui.render')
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
      sumOutput: st.sumOutput,
      sumGenMs: st.sumGenMs,
      sumWallMs: st.sumWallMs,
      sumTtftMs: st.sumTtftMs,
      ttftCount: st.ttftCount,
      // 绝对时刻，重启后倒计时接着走，不会归零成 --。
      cacheExpiresAt: cache && typeof cache.expiresAt === 'number' ? cache.expiresAt : null,
      cacheTtl: cache ? cache.ttl : null,
    })
  } catch (err) {
    return
  }
}

// ---------- 插件入口 ----------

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
    openMetric = null
    lastSig = ''
    try {
      var usage = await $.session.usage()
      if (usage && usage.startedAt) st.startedAt = usage.startedAt
      context = usage && usage.context ? usage.context : null
      // 新进程里 promptCache 往往还没有读数；留 null，交给下面的存档值兜底。
      cache = usage && usage.promptCache && typeof usage.promptCache.expiresAt === 'number' ? usage.promptCache : null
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
        // 同一个会话文件就是同一段数据；/clear 会保持 id 却把 startedAt 推到现在，
        // 所以只在「存档比现在早了一大截」时判定为重新开始，容差两分钟。
        var restarted = saved && typeof saved === 'object' && typeof saved.startedAt === 'number' && st.startedAt - saved.startedAt > 120000
        var same = saved && typeof saved === 'object' && !restarted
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
          st.sumOutput = saved.sumOutput || 0
          st.sumGenMs = saved.sumGenMs || 0
          st.sumWallMs = saved.sumWallMs || 0
          st.sumTtftMs = saved.sumTtftMs || 0
          st.ttftCount = saved.ttftCount || 0
          // 重启后缓存可能已经过期：仍把时刻恢复，warmText 自己会算出 cold。
          if (typeof saved.cacheExpiresAt === 'number') {
            cache = { isWarm: saved.cacheExpiresAt > Date.now(), expiresAt: saved.cacheExpiresAt, ttl: saved.cacheTtl || (cache ? cache.ttl : '1h') }
          }
        }
      } catch (err) {
        st = blankState(st.startedAt)
      }
    }
    try {
      await $.command.register({ name: 'usage-band', description: '打开用量明细浮窗（tok/s / tokens / cache / warm / ttft）' })
    } catch (err) {
      // 不接命令的面照样画这一行。
    }
    // 每秒检查一次：缓存倒计时在走、流式请求的速度在变。
    ticker = $.clock.every(TICK_MS, async function () {
      var sig = lineSignature(lastColumns)
      if (sig !== lastSig || openMetric !== null) {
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
    // 关闭应用前把这一轮的数字写死：下次打开才能接着算。
    if (st) st.savedAt = 0
    try {
      await save($)
    } catch (err) {
      // 存不下也不影响退出。
    }
    return next(e)
  })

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
      // 流被打断：仍然记下 API 报的用量。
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
          var ttftMs = firstAt === null ? null : firstAt - startedAt
          // 会话级累加：平均值靠这些数相除，重启后接着往下累积。
          st.sumOutput += u.output
          st.sumWallMs += wall
          if (u.output > 0 && gen >= 200) st.sumGenMs += gen
          if (ttftMs !== null) {
            st.sumTtftMs += ttftMs
            st.ttftCount += 1
          }
          st.steps.push({
            at: endedAt,
            wallMs: wall,
            genMs: gen,
            ttftMs: ttftMs,
            usage: u,
            // 不足 200 毫秒的跨度读不出速度。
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
        if (usage && usage.promptCache && typeof usage.promptCache.expiresAt === 'number') cache = usage.promptCache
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
    if (e.promptCache && typeof e.promptCache.expiresAt === 'number') cache = e.promptCache
    if (e.context) context = e.context
    $.ui.invalidate('ui.render')
    return next(e)
  })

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

  on('command.run', { command: 'usage-band' }, async function ($, e) {
    var asked = String(e.args || '').trim().toLowerCase()
    var metric = METRICS.indexOf(asked) >= 0 ? asked : 'overview'
    openMetric = metric
    try {
      await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true, closeOnEscape: true, rows: PANE_ROWS })
      $.ui.invalidate('ui.render')
      return { text: '已打开用量明细。' }
    } catch (err) {
      $.ui.invalidate('ui.render')
      return { text: '明细已展开在提示框上方。' }
    }
  })

  on('ui.close', { id: PANE }, async function ($, e, next) {
    openMetric = null
    $.ui.invalidate('ui.render')
    return next(e)
  }).catch(function ($, e, next) {
    return next.called ? next(e) : undefined
  })

  // 终端与移动端：面板
  on('ui.render', { component: 'Pane' }, async function ($, e, next) {
    if (e.requestId !== PANE) return next(e)
    var rows = detailRows(openMetric || 'overview')
    var el = $.ui.resolve(e)
    return el.Box({ key: 'detail', flexDirection: 'column', children: drawRows($, e, rows, { withClose: true }) })
  })

  // 桌面端：提示框旁边的浮窗（绝对定位卡片，收起时宽度 0）
  on('ui.render', { component: 'BesidePrompt' }, async function ($, e, next) {
    if (position !== 'below') return next(e)
    if (e.props.maxColumns < 1) return next(e)
    var el = $.ui.resolve(e)
    if (!openMetric) return el.Box({ key: 'usage-cell', width: 0, children: [] })
    return floatingCard($, e, openMetric)
  })

  // 提示框正下方的一行，横向居中。整行都是我们的字，不再拼引擎的提示。
  on('ui.render', { component: 'PromptHint' }, async function ($, e, next) {
    if (position !== 'below') return next(e)
    var columns = 100
    if (e.viewport && typeof e.viewport.columns === 'number') columns = e.viewport.columns
    return band($, e, Math.max(20, columns))
  })

  // 上方的横带（备用位置）
  on('ui.render', { component: 'AbovePrompt' }, async function ($, e, next) {
    if (position !== 'above') return next(e)
    if (e.props.hasSurvey) return next(e)
    return band($, e, Math.max(24, e.props.bodyColumns || 80))
  })
}

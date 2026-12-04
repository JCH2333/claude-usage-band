// 打印这个插件的实际样子：一行（三种宽度），以及每一种浮窗/面板。
import { register } from '../hooks/usage-band.mjs'

const el = (t) => (p) => ({ type: t, key: p && p.key, props: { ...p } })
const Box = el('Box')
const Text = el('Text')
const Button = el('Button')
const handlers = []
const on = (n, m, h) => {
  handlers.push({ n, matcher: typeof m === 'function' ? null : m, h: typeof m === 'function' ? m : h })
  const r = { catch: () => r }
  return r
}
let surface = 'desktop'
const opened = []
const $ = {
  ui: {
    resolve: () => ({ Box, Text, Button }),
    invalidate: () => {},
    open: async (a) => {
      opened.push(a)
      return { isPlaced: true }
    },
    close: async () => {},
    toast: () => {},
  },
  clock: { every: () => ({ cancel() {} }) },
  store: { get: async () => undefined, set: async () => ({ isSet: true }) },
  command: { register: async () => ({ value: undefined }) },
  session: {
    id: async () => 's1',
    surface: async () => surface,
    usage: async () => ({
      startedAt: Date.now(),
      context: { tokens: 240000, window: 1000000 },
      promptCache: { isWarm: true, expiresAt: Date.now() + 51 * 60000, ttl: '1h' },
    }),
  },
}
register(on, { position: 'below' })
const fire = (n, e) => handlers.filter((x) => x.n === n).pop().h($, e, async () => ({}))
await fire('session.start', {})

const res = {
  turnId: 't', index: 0, answer: 'ok', toolUses: [], stopReason: 'end_turn',
  usage: { input_tokens: 12, cache_read_input_tokens: 240000, cache_creation_input_tokens: 3000, output_tokens: 200, model: 'claude-opus-5-5' },
}
const gen = handlers.filter((x) => x.n === 'turn.step').pop().h(
  $,
  { turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3 },
  () => {
    const g = (async function* () {
      await new Promise((r) => setTimeout(r, 60))
      yield { kind: 'text', index: 0, text: 'a'.repeat(300) }
      await new Promise((r) => setTimeout(r, 400))
      return res
    })()
    g.result = Promise.resolve(res)
    return g
  },
)
for await (const _ of gen) {
  // 读完
}
await fire('turn.complete', { turnId: 't', reason: 'end_turn' })

function show(n) {
  if (!n) return ''
  if (typeof n === 'string') return n
  if (Array.isArray(n)) return n.map(show).join('')
  if (n.type === 'Button') return n.props.label
  return show(n.props && n.props.children)
}
const hook = (component) => handlers.filter((x) => x.n === 'ui.render' && x.matcher && x.matcher.component === component).pop()

console.log('=== 提示行（居中）===')
for (const columns of [120, 80, 46]) {
  const tree = await hook('PromptHint').h($, { surface: 'desktop', component: 'PromptHint', props: {}, viewport: { columns, rows: 40 } }, async () => ({}))
  const w = (tree.props.children || []).map(show).join('')
  console.log(String(columns).padStart(4) + ' 格 |' + w + '|')
}

console.log('')
console.log('=== 点击「缓存命中」后的浮窗（桌面端）===')
const line = await hook('PromptHint').h($, { surface: 'desktop', component: 'PromptHint', props: {}, viewport: { columns: 120, rows: 40 } }, async () => ({}))
const btn = (line.props.children || []).find((c) => c.type === 'Button' && c.key === 'cache')
await btn.props.onPress()
const cell = await hook('BesidePrompt').h($, { surface: 'desktop', component: 'BesidePrompt', props: { maxColumns: 40, floatRows: 30, floatColumns: 120, isWorking: false }, viewport: { columns: 120, rows: 40 } }, async () => ({}))
const card = (cell.props.children || [])[0]
console.log('+' + '-'.repeat(60) + '+')
console.log('| bg=' + card.props.backgroundColor + ' border=' + card.props.borderColor + ' width=' + card.props.width)
const lines = (card.props.children || []).map((k) => show(k))
console.log('| ' + lines.join('\n| '))
console.log('+' + '-'.repeat(60) + '+')

console.log('')
console.log('=== 再点一次：收起 ===')
await btn.props.onPress()
const closed = await hook('BesidePrompt').h($, { surface: 'desktop', component: 'BesidePrompt', props: { maxColumns: 40, floatRows: 30, floatColumns: 120, isWorking: false }, viewport: { columns: 120, rows: 40 } }, async () => ({}))
console.log('收起后单元格宽度 =', JSON.stringify(closed.props.width), '子节点数 =', (closed.props.children || []).length, '| ui.open 调用次数 =', opened.length)

console.log('')
console.log('=== /usage-band（终端面板）===')
surface = 'terminal'
await fire('command.run', { command: 'usage-band', args: '' })
const pane = await hook('Pane').h($, { surface: 'terminal', component: 'Pane', requestId: 'usage-band', props: { bodyColumns: 80 }, viewport: { columns: 100, rows: 40 } }, async () => ({}))
for (const kid of pane.props.children || []) console.log('  ' + show(kid))
console.log('（终端里打开了 Pane：' + JSON.stringify(opened[opened.length - 1]) + '）')
console.log('')
console.log('=== 高度预算：每个数值在小尺寸浮层里都放得下 ===')
for (const metric of ['overview', 'rate', 'tokens', 'cache', 'warm', 'ttft']) {
  await fire('command.run', { command: 'usage-band', args: metric })
  const c = await hook('BesidePrompt').h($, { surface: 'desktop', component: 'BesidePrompt', props: { maxColumns: 40, floatRows: 12, floatColumns: 120, isWorking: false }, viewport: { columns: 120, rows: 40 } }, async () => ({}))
  const k = (c.props.children || [])[0]
  const rowsN = (k.props.children || []).length
  console.log('  ' + metric.padEnd(7) + ' 行数 ' + String(rowsN).padStart(2) + ' / 预算 10  ' + (rowsN <= 10 ? 'ok' : '超出'))
}

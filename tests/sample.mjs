import { register } from '../hooks/usage-band.mjs'

const el = (t) => (p) => ({ type: t, key: p && p.key, props: { ...p } })
const Box = el('Box')
const Text = el('Text')
const Button = el('Button')
const handlers = []
const on = (n, mt, h) => {
  handlers.push({ n, matcher: typeof mt === 'function' ? null : mt, h: typeof mt === 'function' ? mt : h })
  const reg = { catch: () => reg }
  return reg
}
const $ = {
  ui: {
    resolve: () => ({ Box, Text, Button }),
    invalidate: () => {},
    open: async () => ({ isPlaced: true }),
    close: async () => {},
    toast: () => {},
  },
  clock: { every: () => ({ cancel() {} }) },
  store: { get: async () => undefined, set: async () => ({ isSet: true, version: 1 }) },
  command: { register: async () => ({ value: undefined }) },
  session: {
    id: async () => 's1',
    usage: async () => ({ startedAt: Date.now(), context: { tokens: 240000, window: 1000000 }, promptCache: { isWarm: true, expiresAt: Date.now() + 51 * 60000, ttl: '1h' } }),
  },
}
register(on, {})
const fire = (n, e) => {
  const h = handlers.filter((x) => x.n === n).pop()
  return h.h($, e, async () => ({}))
}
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
      await new Promise((r) => setTimeout(r, 300))
      return res
    })()
    g.result = Promise.resolve(res)
    return g
  },
)
for await (const _ of gen) {
  // drain
}
const hintHook = handlers.filter((x) => x.n === 'ui.render' && x.matcher && x.matcher.component === 'PromptHint').pop()
function show(node) {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(show).join('')
  if (node.type === 'Button') return node.props.label
  return show(node.props && node.props.children)
}
for (const columns of [120, 80, 50]) {
  const tree = await hintHook.h($, { surface: 'desktop', component: 'PromptHint', props: { hint: '? for shortcuts' }, viewport: { columns, rows: 40 } }, async () => ({}))
  console.log(String(columns).padStart(3) + ' cols  ' + show(tree))
}

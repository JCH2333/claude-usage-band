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
const $ = {
  ui: { resolve: () => ({ Box, Text, Button }), invalidate: () => {}, open: async () => ({ isPlaced: true }), close: async () => {}, toast: () => {} },
  clock: { every: () => ({ cancel() {} }) },
  store: { get: async () => undefined, set: async () => ({ isSet: true }) },
  command: { register: async () => ({ value: undefined }) },
  session: {
    id: async () => 's1',
    usage: async () => ({
      startedAt: Date.now(),
      context: { tokens: 240000, window: 1000000 },
      promptCache: { isWarm: true, expiresAt: Date.now() + 51 * 60000, ttl: '1h' },
    }),
  },
}
register(on, {})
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
await fire('turn.complete', { turnId: 't', reason: 'end_turn' })
const show = (n) => {
  if (!n) return ''
  if (typeof n === 'string') return n
  if (Array.isArray(n)) return n.map(show).join('')
  if (n.type === 'Button') return n.props.label
  return show(n.props && n.props.children)
}
const paneHook = handlers.filter((x) => x.n === 'ui.render' && x.matcher && x.matcher.component === 'Pane').pop()
const open = async (metric) => {
  await fire('command.run', { command: 'usage-band', args: metric })
  const tree = await paneHook.h($, { surface: 'desktop', component: 'Pane', requestId: 'usage-band', props: { bodyColumns: 90 }, viewport: { columns: 100, rows: 40 } }, async () => ({}))
  const kids = (tree.props.children || []).map(show).join('\n')
  console.log('--- /usage-band ' + (metric || '(overview)') + ' ---')
  console.log(kids)
}
await open('')
await open('cache')

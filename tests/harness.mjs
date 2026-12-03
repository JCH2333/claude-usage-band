// Offline harness: it drives the module's hooks with a fake engine, so the
// numbers, the line and the pane can be checked with no Claude Code session, no
// sign-in and no network. Run it with: node tests/harness.mjs
//
// It is a second pair of eyes, not a substitute for claude plugin test: it does
// not validate the tree against a surface's element table.

import { register } from '../hooks/usage-band.mjs'

// ---------- A fake engine ----------

const el = (type) => (props) => ({ type, key: props && props.key, props: { ...props } })
const Box = el('Box')
const Text = el('Text')
const Button = el('Button')

const calls = { opened: [], closed: [], stored: {}, invalidated: 0, toasts: [], commands: [] }

function dollar() {
  return {
    ui: {
      resolve: () => ({ Box, Text, Button }),
      invalidate: () => {
        calls.invalidated += 1
      },
      open: async (args) => {
        calls.opened.push(args)
        return { isPlaced: true }
      },
      close: async (args) => {
        calls.closed.push(args)
      },
      toast: (text) => calls.toasts.push(text),
    },
    clock: { every: () => ({ cancel: () => {} }), now: async () => Date.now() },
    store: {
      get: async (key) => calls.stored[key],
      set: async (key, value) => {
        calls.stored[key] = value
        return { isSet: true, version: 1 }
      },
    },
    command: {
      register: async (spec) => {
        calls.commands.push(spec)
        return { value: undefined }
      },
    },
    session: {
      id: async () => 'session-1',
      usage: async () => ({
        startedAt: Date.now() - 60000,
        context: { tokens: 240000, window: 1000000, percent: 24 },
      }),
    },
  }
}

const handlers = []
const matches = (matcher, name, key) => {
  if (!matcher) return true
  if (matcher.component && matcher.component !== name) return false
  if (matcher.element && matcher.element !== key) return false
  return true
}
// `on` returns a registration, as the engine's does, so a hook can chain `.catch`.
const on = (name, matcher, hook) => {
  if (typeof matcher === 'function') handlers.push({ name, matcher: null, hook: matcher })
  else handlers.push({ name, matcher, hook })
  const registration = { catch: () => registration }
  return registration
}

function picks(name, extra) {
  return handlers.filter((h) => h.name === name && matches(h.matcher, extra && extra.component, extra && extra.element))
}

async function fire(name, e, extra) {
  const list = picks(name, extra)
  if (!list.length) throw new Error('no hook for ' + name)
  let out = extra && extra.beneath !== undefined ? extra.beneath : { surface: 'desktop' }
  for (const h of list) {
    const next = async (event) => out
    out = await h.hook(dollar(), e, next)
  }
  return out
}

async function render(component, props, viewport) {
  const list = picks('ui.render', { component })
  const e = {
    surface: 'desktop',
    component,
    requestId: (props && props.requestId) || component.toLowerCase(),
    props: props || {},
    viewport: viewport || { columns: 100, rows: 40 },
  }
  let out = { type: 'engine' }
  for (const h of list) {
    const next = async (event) => out
    const mine = await h.hook(dollar(), e, next)
    if (mine && mine.type !== 'engine') out = mine
  }
  return out.type === 'engine' ? null : out
}

function textOf(node, out) {
  out = out || []
  if (!node) return out
  if (typeof node === 'string') {
    out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    for (const n of node) textOf(n, out)
    return out
  }
  if (node.type === 'Button' && node.props && typeof node.props.label === 'string') out.push(node.props.label)
  const kids = node.props && node.props.children
  if (kids) textOf(kids, out)
  return out
}

function kidsOf(node) {
  return (node && node.props && node.props.children) || []
}

// ---------- Scenarios ----------

register(on, { position: 'below', keepHint: true })

let pass = 0
let fail = 0
function expect(name, ok, got) {
  if (ok) {
    pass += 1
    console.log('  pass  ' + name)
  } else {
    fail += 1
    console.log('  FAIL  ' + name + '   got: ' + got)
  }
}

await fire('session.start', { cwd: '/tmp', surface: 'terminal' })
expect('registers /usage-band', calls.commands.some((c) => c.name === 'usage-band'), JSON.stringify(calls.commands))

// An empty line before any request.
let line = await render('PromptHint', { isDraft: false, isWorking: false, hint: '? for shortcuts' }, { columns: 100, rows: 40 })
let labels = kidsOf(line).filter((c) => c.type === 'Button').map((b) => b.key)
expect('draws five values', labels.join(',') === 'rate,tokens,cache,warm,ttft', labels.join(','))
expect('empty line reads --', textOf(line).join('').includes('tok/s --'), textOf(line).join(''))

// One main request: 200 output tokens, 240k read from the cache, 3k written.
const result = {
  turnId: 't',
  index: 0,
  answer: 'ok',
  toolUses: [],
  stopReason: 'end_turn',
  usage: {
    input_tokens: 12,
    cache_read_input_tokens: 240000,
    cache_creation_input_tokens: 3000,
    output_tokens: 200,
    model: 'claude-opus-5-5',
  },
}
const streamHook = picks('turn.step')[0].hook
const nextStream = () => {
  const gen = (async function* () {
    await new Promise((r) => setTimeout(r, 20))
    yield { kind: 'text', index: 0, text: 'x'.repeat(120) }
    // A real span: a speed needs one to divide by.
    await new Promise((r) => setTimeout(r, 300))
    yield { kind: 'text', index: 0, text: 'y'.repeat(80) }
    return result
  })()
  gen.result = Promise.resolve(result)
  return gen
}
const gen = streamHook(dollar(), { turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3 }, nextStream)
for await (const _ of gen) {
  // drain the stream
}

line = await render('PromptHint', { isDraft: false, isWorking: false, hint: '? for shortcuts' }, { columns: 100, rows: 40 })
const shown = textOf(line).join('')
expect('counts the tokens', shown.includes('tok 243k'), shown)
expect('counts the hit rate', shown.includes('cache 99%'), shown)
expect('has a speed', /tok\/s [0-9]+/.test(shown), shown)
expect('has a first-token time', /ttft [0-9]+ms/.test(shown), shown)

// A narrow row drops the least important values, never the numbers it can keep.
const narrow = await render('PromptHint', { isDraft: false, isWorking: false, hint: '' }, { columns: 30, rows: 40 })
const narrowLabels = kidsOf(narrow).filter((c) => c.type === 'Button').map((b) => b.key)
expect('a narrow row keeps what fits', narrowLabels.length >= 2 && narrowLabels.length < 5, narrowLabels.join(','))

// The hint the engine drew comes back at the right when there is room.
expect('keeps the engine hint', shown.includes('? for shortcuts'), shown)

// A press opens the pane on that value.
const cacheButton = kidsOf(line).find((c) => c.type === 'Button' && c.key === 'cache')
await cacheButton.props.onPress()
expect('opens the pane', calls.opened.length === 1 && calls.opened[0].id === 'usage-band', JSON.stringify(calls.opened))

const pane = await render('Pane', { requestId: 'usage-band', bodyColumns: 80, title: 'Usage detail', isFocused: true })
const paneText = textOf(pane).join('\n')
expect('the pane names the value', paneText.includes('prompt cache'), paneText.slice(0, 120))
expect('the pane shows the hit rate', paneText.includes('98.8%'), paneText.slice(0, 400))

// /usage-band opens the overview, and names each part.
await fire('command.run', { command: 'usage-band', args: '' }, { component: 'command' })
const overview = await render('Pane', { requestId: 'usage-band', bodyColumns: 80, title: 'Usage detail', isFocused: true })
const overviewText = textOf(overview).join('\n')
expect('the overview names every figure', overviewText.includes('the line') && overviewText.includes('ttft'), overviewText.slice(0, 200))

// /usage-band warm jumps to that value.
await fire('command.run', { command: 'usage-band', args: 'warm' }, { component: 'command' })
const warmPane = await render('Pane', { requestId: 'usage-band', bodyColumns: 80, title: 'Usage detail', isFocused: true })
expect('a named value opens its own pane', textOf(warmPane).join('\n').includes('what keeps it warm'), textOf(warmPane).join('\n').slice(0, 200))

// The pane's Close button closes it.
const closeButton = kidsOf(warmPane).filter((c) => c.type === 'Box').flatMap((b) => kidsOf(b)).find((c) => c.type === 'Button' && c.key === 'close')
await closeButton.props.onPress()
expect('the Close button closes the pane', calls.closed.length === 1 && calls.closed[0].id === 'usage-band', JSON.stringify(calls.closed))

// The figures survive a reload: they were saved and read back.
await fire('turn.complete', { turnId: 't', reason: 'end_turn', agentId: undefined })
expect('saves what it counted', !!calls.stored['usage-band:session:session-1'], Object.keys(calls.stored).join(','))

console.log('')
console.log(pass + ' pass, ' + fail + ' fail')
process.exitCode = fail ? 1 : 0

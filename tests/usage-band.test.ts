import { expect, test, mock } from 'claude-code/testing'

// The engine's own test kit: no session, no sign-in, no network. It loads the
// mod, fires events through its hooks, draws each site on a real surface's
// element table, and presses the Buttons the drawing holds.

const USAGE = {
  startedAt: Date.UTC(2026, 11, 3, 12, 0, 0),
  context: { tokens: 240000, window: 1000000, percent: 24 },
  rateLimits: [],
}

// A world with the answers a session gives: a usage reading, a session id, a
// store, a clock, and a command list.
function world(on: any, opts: any = {}) {
  const clock = mock.clock(on)
  mock.store(on, opts.store ?? {})
  on('session.start', () => ({ cwd: '/work' }))
  on('session.usage', () => ({ value: { ...USAGE, promptCache: opts.promptCache ?? null } }))
  on('session.id', () => ({ value: 'session-1' }))
  on('command.register', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['drawn by Claude Code'] }))
  return clock
}

const START = { cwd: '/work', surface: 'terminal' as const }
const HINT = { isDraft: false, isWorking: false, hint: '? for shortcuts' }

// One main request answered with this usage, after two text blocks.
function stepStub(on: any, usage: any) {
  on('turn.step', async function* () {
    yield { kind: 'text', index: 0, text: 'x'.repeat(120) }
    yield { kind: 'text', index: 0, text: 'y'.repeat(80) }
    return { turnId: 't', index: 0, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage }
  })
}

async function request($: any) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3 })
  let step = await stream.next()
  while (step.done !== true) step = await stream.next()
  return step.value
}

for (const surface of ['terminal', 'desktop'] as const) {
  test('the line draws five plain values on the ' + surface, async ($, on) => {
    world(on)
    await $.session.start(START)
    const ui = await $.ui.mount({
      plugin: 'usage-band',
      surface,
      component: 'PromptHint',
      props: HINT as any,
      viewport: { columns: 110, rows: 40 },
    })
    expect(await ui.find({ type: 'Button', key: 'rate' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'tokens' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'cache' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'warm' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'ttft' })).toBeDefined()
    // No color, no icon: plain text only.
    const texts = await ui.findAll({ type: 'Text' })
    for (const t of texts) {
      expect(t.props.color).toBeUndefined()
      expect(t.props.backgroundColor).toBeUndefined()
    }
    await ui.unmount()
  })
}

test('a request fills in the numbers', async ($, on) => {
  world(on)
  stepStub(on, {
    input_tokens: 12,
    cache_read_input_tokens: 240000,
    cache_creation_input_tokens: 3000,
    output_tokens: 200,
    model: 'claude-opus-5-5',
  })
  await $.session.start(START)
  const answer = await request($)
  expect(answer.usage.output_tokens).toBe(200)

  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'PromptHint',
    props: HINT as any,
    viewport: { columns: 110, rows: 40 },
  })
  const tokens = await ui.find({ key: 'tokens' })
  expect(tokens?.text).toContain('243k')
  const cache = await ui.find({ key: 'cache' })
  expect(cache?.text).toContain('99%')
  const ttft = await ui.find({ key: 'ttft' })
  expect(ttft?.text).toContain('ttft')
  await ui.unmount()
})

test('a press on a value opens the detail pane on it', async ($, on) => {
  world(on)
  stepStub(on, {
    input_tokens: 12,
    cache_read_input_tokens: 240000,
    cache_creation_input_tokens: 3000,
    output_tokens: 200,
    model: 'claude-opus-5-5',
  })
  await $.session.start(START)
  await request($)

  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'PromptHint',
    props: HINT as any,
    viewport: { columns: 110, rows: 40 },
  })
  await ui.press({ key: 'cache' })

  const pane = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'usage-band',
    props: { title: 'Usage detail', isFocused: true, bodyColumns: 80, placement: 'inline' } as any,
    viewport: { columns: 90, rows: 40 },
  })
  expect(await pane.find({ type: 'Text', text: /prompt cache/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /served from cache/ })).toBeDefined()
  expect(await pane.find({ type: 'Button', key: 'close' })).toBeDefined()
  await pane.unmount()
  await ui.unmount()
})

test('the hint under the prompt keeps the engine words at its right', async ($, on) => {
  world(on)
  await $.session.start(START)
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'PromptHint',
    props: HINT as any,
    viewport: { columns: 120, rows: 40 },
  })
  expect(await ui.find({ type: 'Text', text: /\? for shortcuts/ })).toBeDefined()
  await ui.unmount()
})

test('a narrow row drops the least important values, not the numbers', async ($, on) => {
  world(on)
  await $.session.start(START)
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'PromptHint',
    props: HINT as any,
    viewport: { columns: 34, rows: 40 },
  })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.length).toBeGreaterThanOrEqual(2)
  expect(buttons.length).toBeLessThan(5)
  await ui.unmount()
})

test('/usage-band opens the overview of every figure', async ($, on) => {
  world(on)
  await $.session.start(START)
  const answer = await $.command.run({ command: 'usage-band', args: '' })
  expect(answer.text).toContain('Usage detail')

  const pane = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'usage-band',
    props: { title: 'Usage detail', isFocused: true, bodyColumns: 80, placement: 'inline' } as any,
    viewport: { columns: 90, rows: 40 },
  })
  expect(await pane.find({ type: 'Text', text: /the line/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /ttft/ })).toBeDefined()
  await pane.unmount()
})

test('/usage-band warm opens that value alone', async ($, on) => {
  world(on, { promptCache: { isWarm: true, expiresAt: Date.now() + 51 * 60000, ttl: '1h' } })
  await $.session.start(START)
  await $.command.run({ command: 'usage-band', args: 'warm' })
  const pane = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'usage-band',
    props: { title: 'Usage detail', isFocused: true, bodyColumns: 80, placement: 'inline' } as any,
    viewport: { columns: 90, rows: 40 },
  })
  expect(await pane.find({ type: 'Text', text: /what keeps it warm/ })).toBeDefined()
  // The countdown reads in minutes for a 1-hour cache.
  expect(await pane.find({ type: 'Text', text: /51m/ })).toBeDefined()
  await pane.unmount()
})

// One site draws, the other passes: the line lives under the prompt unless the
// option moves it above.
test('the band above the prompt is left alone while the line is under it', async ($, on) => {
  world(on)
  await $.session.start(START)
  const props = {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 110,
    scroll: { bodyRows: 6 },
  }
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: props as any,
    viewport: { columns: 110, rows: 40 },
  })
  expect(await ui.find({ type: 'Button', key: 'tokens' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'drawn by Claude Code' })).toBeDefined()
  await ui.unmount()
})
test('a resumed session keeps the figures it had', async ($, on) => {
  world(on, {
    store: {
      'usage-band:session:session-1': {
        at: Date.now(),
        startedAt: USAGE.startedAt,
      total: { input: 100, read: 800000, write: 20000, output: 3000 },
      main: { input: 100, read: 800000, write: 20000, output: 3000 },
      steps: [],
      agents: 0,
      rewrites: 4,
      rate: 40,
        ttft: 1200,
      },
    },
  })
  await $.session.start(START)
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'PromptHint',
    props: HINT as any,
    viewport: { columns: 110, rows: 40 },
  })
  const tokens = await ui.find({ key: 'tokens' })
  expect(tokens?.text).toContain('823k')
  const cache = await ui.find({ key: 'cache' })
  expect(cache?.text).toContain('98%')
  await ui.unmount()
})

test('/clear starts the figures over instead of restoring an older save', async ($, on) => {
  world(on, {
    store: {
      'usage-band:session:session-1': {
        at: Date.now(),
        startedAt: USAGE.startedAt - 3600000,
        total: { input: 100, read: 800000, write: 20000, output: 3000 },
      },
    },
  })
  await $.session.start(START)
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'PromptHint',
    props: HINT as any,
    viewport: { columns: 110, rows: 40 },
  })
  const tokens = await ui.find({ key: 'tokens' })
  expect(tokens?.text).toContain('tok 0')
  await ui.unmount()
})
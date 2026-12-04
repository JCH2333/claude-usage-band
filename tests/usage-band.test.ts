import { expect, test, mock } from 'claude-code/testing'

// 引擎自带的测试套件：无需会话、无需登录、无需网络。它加载插件、按真实事件调用钩子，
// 并在指定端的元素表上画出来、按按钮。

const USAGE = {
  startedAt: Date.UTC(2026, 11, 4, 1, 0, 0),
  context: { tokens: 240000, window: 1000000, percent: 24 },
  rateLimits: [],
}

const HINT = { isDraft: false, isWorking: false, hint: '? for shortcuts' }

function world(on: any, opts: any = {}) {
  mock.clock(on)
  mock.store(on, opts.store ?? {})
  on('session.start', () => ({ cwd: '/work' }))
  on('session.usage', () => ({ value: { ...USAGE, promptCache: opts.promptCache ?? null } }))
  on('session.id', () => ({ value: 'session-1' }))
  on('session.surface', () => ({ value: opts.surface ?? 'desktop' }))
  on('command.register', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['引擎自己画的'] }))
}

const START = { cwd: '/work', surface: 'terminal' as const }

const REQUEST = {
  input_tokens: 12,
  cache_read_input_tokens: 240000,
  cache_creation_input_tokens: 3000,
  output_tokens: 200,
  model: 'claude-opus-5-5',
}

// 一次请求：先两段正文，再报用量。
function answerWith(on: any, usage: any = REQUEST) {
  on('turn.step', async function* () {
    yield { kind: 'text', index: 0, text: 'a'.repeat(200) }
    await new Promise((r) => setTimeout(r, 260))
    yield { kind: 'text', index: 0, text: 'b'.repeat(200) }
    return { turnId: 't', index: 0, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage }
  })
}

async function request($: any) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3 })
  let step = await stream.next()
  while (step.done !== true) step = await stream.next()
  return step.value
}

async function hint($: any, surface: 'terminal' | 'desktop', columns = 120) {
  return $.ui.mount({
    plugin: 'usage-band',
    surface,
    component: 'PromptHint',
    props: HINT as any,
    viewport: { columns, rows: 40 },
  })
}

test('提示行是五个中文数字，居中，无颜色无图标', async ($, on) => {
  world(on)
  await $.session.start(START)
  const ui = await hint($, 'desktop')
  for (const key of ['rate', 'tokens', 'cache', 'warm', 'ttft']) {
    expect(await ui.find({ type: 'Button', key })).toBeDefined()
  }
  const band = await ui.find({ key: 'usage-band' })
  expect(band?.props.width).toBe('100%')
  expect(band?.props.justifyContent).toBe('center')
  for (const t of await ui.findAll({ type: 'Text' })) {
    expect(t.props.color).toBeUndefined()
    expect(t.props.backgroundColor).toBeUndefined()
  }
  await ui.unmount()
})

test('数字取自 API 的真实计数', async ($, on) => {
  world(on)
  answerWith(on)
  await $.session.start(START)
  await request($)
  const ui = await hint($, 'desktop')
  // 240,000 + 3,000 + 12 + 200 = 243,212 → 24万
  expect((await ui.find({ key: 'tokens' }))?.text).toContain('243k')
  expect((await ui.find({ key: 'tokens' }))?.text).toContain('token总量')
  expect((await ui.find({ key: 'cache' }))?.text).toContain('缓存率 99%')
  expect((await ui.find({ key: 'ttft' }))?.text).toContain('首字延迟')
  await ui.unmount()
})

test('点击数字在桌面端弹出浮窗，再点收起，不打开面板', async ($, on) => {
  world(on, { surface: 'desktop' })
  answerWith(on)
  await $.session.start(START)
  await request($)
  const ui = await hint($, 'desktop')
  await ui.press({ key: 'cache' })

  const beside = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'BesidePrompt',
    props: { maxColumns: 40, floatRows: 30, floatColumns: 120, isWorking: false } as any,
    viewport: { columns: 120, rows: 40 },
  })
  // 浮窗是绝对定位的卡片，贴在提示框上方。
  const card = await beside.find({ key: 'usage-card' })
  expect(card?.props.position).toBe('absolute')
  expect(card?.props.anchor).toBe('above')
  // 不透明底色：主题键在这个站点解析不出实体色，必须是写死的十六进制。
  expect(card?.props.backgroundColor).toMatch(/^#[0-9a-f]{6}$/)
  expect(card?.props.borderStyle).toBe('round')
  // 关掉这个站点的等宽网格，文字才是界面字体而不是像素格。
  expect(card?.props.mono).toBe(false)
  // 卡片放得下一屏，才不会被 floatRows 从顶端裁掉。
  expect(((card?.props.children || []) as any[]).length).toBeLessThanOrEqual(22)
  expect(await beside.find({ type: 'Text', text: /命中率/ })).toBeDefined()
  expect(await beside.find({ type: 'Text', text: /240,000/ })).toBeDefined()
  await beside.unmount()

  // 再点一次：收起成 0 宽的格子。
  await ui.press({ key: 'cache' })
  const closed = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'BesidePrompt',
    props: { maxColumns: 40, floatRows: 30, floatColumns: 120, isWorking: false } as any,
    viewport: { columns: 120, rows: 40 },
  })
  expect((await closed.find({ key: 'usage-cell' }))?.props.width).toBe(0)
  expect(await closed.find({ key: 'usage-card' })).toBeUndefined()
  await closed.unmount()
  await ui.unmount()
})

test('窗口窄时先丢掉最不重要的值，绝不换行', async ($, on) => {
  world(on)
  await $.session.start(START)
  const wide = await hint($, 'desktop', 120)
  expect((await wide.findAll({ type: 'Button' })).length).toBe(5)
  await wide.unmount()
  const narrow = await hint($, 'desktop', 44)
  const kept = await narrow.findAll({ type: 'Button' })
  expect(kept.length).toBeGreaterThanOrEqual(2)
  expect(kept.length).toBeLessThan(5)
  await narrow.unmount()
})

test('/usage-band 在桌面端展开浮窗', async ($, on) => {
  world(on, { surface: 'desktop' })
  await $.session.start(START)
  const answer = await $.command.run({ command: 'usage-band', args: '' })
  expect(answer.text).toContain('用量明细')
  const beside = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'BesidePrompt',
    props: { maxColumns: 40, floatRows: 30, floatColumns: 120, isWorking: false } as any,
    viewport: { columns: 120, rows: 40 },
  })
  expect(await beside.find({ type: 'Text', text: /全部数据一览/ })).toBeDefined()
  expect(await beside.find({ type: 'Text', text: /tok\/s/ })).toBeDefined()
  expect(await beside.find({ type: 'Text', text: /token总量/ })).toBeDefined()
  await beside.unmount()
})

test('/usage-band 缓存剩余 只展开那一项', async ($, on) => {
  world(on, { promptCache: { isWarm: true, expiresAt: Date.now() + 51 * 60000, ttl: '1h' } })
  await $.session.start(START)
  await $.command.run({ command: 'usage-band', args: 'warm' })
  const beside = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'desktop',
    component: 'BesidePrompt',
    props: { maxColumns: 40, floatRows: 30, floatColumns: 120, isWorking: false } as any,
    viewport: { columns: 120, rows: 40 },
  })
  expect(await beside.find({ type: 'Text', text: /什么会让它失效/ })).toBeDefined()
  expect(await beside.find({ type: 'Text', text: /51m/ })).toBeDefined()
  await beside.unmount()
})

test('终端上点击数字打开 Pane，内容同样是中文', async ($, on) => {
  world(on, { surface: 'terminal' })
  answerWith(on)
  await $.session.start(START)
  await request($)
  const ui = await hint($, 'terminal')
  await ui.press({ key: 'tokens' })
  const pane = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'usage-band',
    props: { title: '用量明细', isFocused: true, bodyColumns: 80, placement: 'inline' } as any,
    viewport: { columns: 90, rows: 40 },
  })
  expect(await pane.find({ type: 'Text', text: /全部 tokens/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /input 命中缓存/ })).toBeDefined()
  expect(await pane.find({ type: 'Button', key: 'close' })).toBeDefined()
  await pane.unmount()
  await ui.unmount()
})

test('重载后接着算', async ($, on) => {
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
  const ui = await hint($, 'desktop')
  // 100 + 800,000 + 20,000 + 3,000 = 823,100 → 823k
  expect((await ui.find({ key: 'tokens' }))?.text).toContain('823k')
  expect((await ui.find({ key: 'cache' }))?.text).toContain('98%')
  await ui.unmount()
})

test('/clear 之后从零算，不读旧存档', async ($, on) => {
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
  const ui = await hint($, 'desktop')
  expect((await ui.find({ key: 'tokens' }))?.text).toContain('token总量 0')
  await ui.unmount()
})

test('上方横带位置：不接管时把底座让给别的插件', async ($, on) => {
  world(on)
  await $.session.start(START)
  const ui = await $.ui.mount({
    plugin: 'usage-band',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 6, bodyColumns: 110, scroll: { bodyRows: 6 } } as any,
    viewport: { columns: 110, rows: 40 },
  })
  expect(await ui.find({ type: 'Button', key: 'tokens' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '引擎自己画的' })).toBeDefined()
  await ui.unmount()
})

test('浮层高度跟着 floatRows 收：超了从末尾整段丢弃，不会被顶端裁', async ($, on) => {
  world(on, { surface: 'desktop' })
  await $.session.start(START)
  for (const metric of ['overview', 'rate', 'tokens', 'cache', 'warm', 'ttft']) {
    await $.command.run({ command: 'usage-band', args: metric })
    for (const floatRows of [8, 12, 20, 40]) {
      const beside = await $.ui.mount({
        plugin: 'usage-band',
        surface: 'desktop',
        component: 'BesidePrompt',
        props: { maxColumns: 40, floatRows, floatColumns: 120, isWorking: false } as any,
        viewport: { columns: 120, rows: 40 },
      })
      const card = await beside.find({ key: 'usage-card' })
      const rows = ((card?.props.children || []) as any[]).length
      // 边框占两行，内容必须进 floatRows - 2。
      // 边框两行 + 上下内边距各一行，内容必须进剩余空间。
      expect(rows).toBeLessThanOrEqual(Math.min(floatRows, 34) - 4)
      // 标题永远在，不会被丢。
      await beside.unmount()
    }
  }
})

import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { CALL_FLOOR, EVENT_FLOOR, EVENT_MIN, OK_COLOR, RUN_FLOOR } from './lib/table'

// The kit runs tests with a console; the mod's own typings have none.
declare const console: { log: (...parts: unknown[]) => void }

// Runs `/session-viz <args>` as the person typing it would.
const viz = async ($: Engine, args: string): Promise<string> =>
  (
    await $.command.run({
      command: 'session-viz',
      args,
      origin: { kind: 'composer' },
      presentation: { isFullscreen: true, columns: 160 },
    })
  ).text ?? ''

// Engine-level tests: the hooks module runs against the engine itself, and the
// test's own hooks stand for what lies beneath the mod (the tools, the pane
// host, the clock). Each is named for what it proves.

const PANE_ID = 'session-visualizer'
const START = 1_700_000_000_000

// What sits beneath the mod in every test: a mocked clock, a pane host that
// remembers what is open, and a command registry that accepts /session-viz.
function world(on: On) {
  const clock = mock.clock(on, { now: START })
  const open = new Set<string>()
  const opens: unknown[] = []
  on('command.register', () => ({ value: { command: 'session-viz' } }))
  on('ui.open', (_, e) => {
    open.add(e.id)
    opens.push(e)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    open.delete(e.id)
    return { value: undefined }
  })
  on('ui.panes', () => ({
    value: [...open].map(id => ({
      id,
      title: 'Viz',
      isShown: true,
      isFocused: false,
      isPlaced: true,
    })),
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  return { clock, open, opens }
}

const PANE = {
  plugin: 'session-visualizer',
  component: 'Pane',
  requestId: PANE_ID,
  props: {
    title: 'Viz',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

// One line of `/session-viz stats`, by its label, as a number.
function stat(text: string, label: string, at = 0): number {
  const line = text.split('\n').find(one => one.startsWith(`${label}:`))
  if (line === undefined) throw new Error(`no "${label}" line in:\n${text}`)
  const numbers = line.slice(label.length + 1).match(/\d[\d,]*(\.\d+)?/g) ?? []

  return Number((numbers[at] ?? 'NaN').replace(/,/g, ''))
}

// ---- Passive and fail-open (ADR-0001) -----------------------------------------

test('a tool call passes through unchanged: the same event goes down, the same result comes back', async ($, on) => {
  world(on)
  const seen: unknown[] = []
  const answer = { result: { stdout: 'hi', stderr: '', interrupted: false } }
  on('tool.call', (_, e) => {
    seen.push(e)
    return answer
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, '')

  const ran = await $.tool.call({ tool: 'Bash', command: 'echo hi' })

  expect(seen).toHaveLength(1)
  expect(seen[0]).toEqual(expect.objectContaining({ tool: 'Bash', command: 'echo hi' }))
  expect(ran).toEqual(answer)
})

test('no hook denies or rewrites: an error, a deny and a tool the Viz ignores all come back as given', async ($, on) => {
  world(on)
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') return { result: { stdout: '', stderr: 'boom', interrupted: false }, isError: true }
    if (e.tool === 'Read') return { deny: 'not here' }
    return { result: { ok: true } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, '')

  const failed = await $.tool.call({ tool: 'Bash', command: 'false' })
  const denied = await $.tool.call({ tool: 'Read', file_path: '/etc/hosts' })
  const ignored = await $.tool.call({ tool: 'TodoWrite', todos: [] })

  expect(failed).toEqual(expect.objectContaining({ isError: true }))
  expect(denied).toEqual(expect.objectContaining({ deny: 'not here' }))
  expect(ignored).toEqual(expect.objectContaining({ result: { ok: true } }))
})

test('a thrown recording error never reaches the session', async ($, on) => {
  world(on)
  // A saved model that is not a model: recording from it throws.
  on('state.get', { key: 'model' }, () => ({
    value: { value: { shape: 'model-4', value: { hubs: 7, inFlight: {}, maxNodes: 300, agents: [], log: [] } }, version: 1 },
  }))
  const answer = { result: { stdout: 'fine', stderr: '', interrupted: false } }
  on('tool.call', () => answer)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ran = await $.tool.call({ tool: 'Bash', command: 'ls' })
  const text = await viz($, 'stats')

  expect(ran).toEqual(answer)
  // The error happened, and was counted rather than thrown.
  expect(stat(text, 'recording errors') >= 1).toBe(true)
})

// ---- Hook timing (Phase 4a) -----------------------------------------------------

// Real time, since a run is timed with `performance.now()`, not the mocked clock.
async function sleep(ms: number): Promise<void> {
  const until = performance.now() + ms
  while (performance.now() < until) await Promise.resolve()
}

test('a settings event passes through untouched: the same answer comes back, whether it blocks or not', async ($, on) => {
  world(on)
  on('classic.Stop', () => ({ block: 'keep going' }))
  on('classic.Notification', () => ({}))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(await $.classic.Stop({ stop_hook_active: false })).toEqual({ block: 'keep going' })
  expect(await $.classic.Notification({ message: 'hi', notification_type: 'idle_prompt' })).toEqual({})
})

test('a thrown recording error in the hook timer never reaches the session', async ($, on) => {
  world(on)
  on('state.get', { key: 'hooks' }, () => ({
    value: { value: { shape: 'hooks-1', value: { events: 7, worst: 7 } }, version: 1 },
  }))
  on('classic.Stop', () => ({ block: 'keep going' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(await $.classic.Stop({ stop_hook_active: false })).toEqual({ block: 'keep going' })
  expect(stat(await viz($, 'stats'), 'recording errors') >= 1).toBe(true)
})

test('a run that reaches the shortest timeout in the settings is listed as timed out, with its limit', async ($, on) => {
  const { clock } = world(on)
  // A 10 ms limit (settings give seconds), so a 40 ms hook is past it.
  on('settings.read', () => ({
    value: { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'slow.sh', timeout: 0.01 }] }] } },
  }))
  on('classic.Stop', async () => {
    await sleep(40)
    return {}
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, '')

  await viz($, 'hooks on')
  await $.classic.Stop({ stop_hook_active: false })
  await clock.advance(1_500)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(one => one.text)
  expect(texts).toContain('Slowest hook runs')
  expect(texts).toContain('Hook events')
  expect(texts).toContain('timed out')
  expect(texts).toContain('Stop')
  // The Hooks Node is on the drawing, tinted red (its run used all of its limit).
  const drawing = (await ui.findAll({ type: 'Svg' })).find(one => String(one.props.alt).startsWith('The Viz:'))
  expect(String(drawing?.props.source)).toContain('fill:hsl(0 ')
  await ui.unmount()
})

test('the two Hooks lists are hidden until /session-viz hooks shows them; then the timed-out run is first', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')
  await clock.advance(12_500)

  const textsNow = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const texts = (await ui.findAll({ type: 'Text' })).map(one => one.text)
    await ui.unmount()

    return texts
  }
  // The call table is always there; the lists are not.
  const hidden = await textsNow()
  expect(hidden).toContain('Call')
  expect(hidden).not.toContain('Slowest hook runs')
  expect(hidden).not.toContain('Hook events')

  await viz($, 'hooks on')
  await clock.advance(1_500)
  const texts = await textsNow()
  const first = texts.indexOf('Slowest hook runs')
  expect(first >= 0).toBe(true)
  expect(texts.indexOf('Hook events') > first).toBe(true)
  expect(texts[texts.indexOf('Result', first) + 2]).toBe('PreToolUse')
  expect(texts).toContain('timed out')

  await viz($, 'hooks off')
  await clock.advance(1_500)
  expect(await textsNow()).not.toContain('Slowest hook runs')
})

test('the demo draws the session token total in the drawing, with its hover', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')
  await clock.advance(12_500)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const svg = (await ui.findAll({ type: 'Svg' })).map(one => String(one.props.source)).join('')
  await ui.unmount()
  expect(svg).toMatch(/Tokens in [\d.]+[kM]? · out [\d.]+[kM]? · cache \d+%/)
  expect(svg).toContain('Tokens this session')
})

test('the demo shows an allowed, an asked and a denied tool, and three models', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')
  await clock.advance(13_000)

  const svg = await drawingSource($)
  expect(svg).toContain('WebFetch: 0 allowed, 0 asked, 1 denied')
  expect(svg).toContain('Write: 0 allowed, 1 asked, 0 denied')
  expect(svg).toContain('Bash: 1 allowed, 0 asked, 0 denied')
  // Denied is red (hue 0), asked amber (hue 54); an allowed tool is not tinted.
  expect(svg).toContain('fill:hsl(0 65% 48%)')
  expect(svg).toContain('fill:hsl(54 65% 48%)')
  expect(svg).toContain('claude-sonnet-5-5')
})

test('a Model row in the call table shows its tokens under In and Out; other rows show dashes', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')
  await clock.advance(12_500)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(one => one.text)
  await ui.unmount()
  expect(texts).toContain('In')
  expect(texts).toContain('Out')
  // A count such as 2.4k or 700 is listed for a model request, and a dash for the rest.
  expect(texts.some(one => /^\d+(\.\d)?k$/.test(one))).toBe(true)
  expect(texts).toContain('–')
})


type Node = { type: string; props: Record<string, unknown>; text?: string; children?: unknown[] }
// Whether a node, or anything under it, is an Svg.
const holdsSvg = (node: unknown): boolean => {
  if (typeof node !== 'object' || node === null) return false
  const one = node as Node

  return one.type === 'Svg' || (one.children ?? []).some(holdsSvg)
}

test('the three tables shrink to a floor then scroll sideways, keeping every column and leaving the drawing alone', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')
  await viz($, 'hooks on')
  await clock.advance(12_500)

  const CALL_HEADERS = ['Time', 'Lane', 'Call', 'Agent', 'In', 'Out', 'Took', 'Result']
  const RUN_HEADERS = ['Time', 'Event', 'For', 'Took', 'Limit', 'Result']
  const EVENT_HEADERS = ['Event', 'Runs', 'Slowest', 'Average', 'Timeouts']
  const paneAt = async (columns: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns }, surface: 'desktop' })
    const texts = (await ui.findAll({ type: 'Text' })).map(one => one.text)
    const boxes = (await ui.findAll({ type: 'Box' })) as Node[]
    await ui.unmount()
    const runs = texts.indexOf('Slowest hook runs')
    const events = texts.indexOf('Hook events')
    expect(runs >= 0 && events > runs).toBe(true)

    return {
      call: texts.slice(0, runs).filter(one => CALL_HEADERS.includes(one)).slice(0, CALL_HEADERS.length),
      runs: texts.slice(runs + 1, events).filter(one => RUN_HEADERS.includes(one)),
      events: texts.slice(events + 1).filter(one => EVENT_HEADERS.includes(one)),
      scrollers: boxes.filter(one => one.props.overflowX === 'scroll'),
      texts,
    }
  }

  // The cells the header row of a scroller lays out.
  const rowWidth = (scroller: Node | undefined): number =>
    ((scroller?.children?.[0] as Node | undefined)?.children ?? []).reduce<number>(
      (sum, cell) => sum + Number((cell as Node).props.width ?? 0),
      0,
    )

  // Wide or very narrow, nothing is dropped: each table has all its columns.
  for (const columns of [120, 80, 65, 45, 32]) {
    const pane = await paneAt(columns)
    expect(pane.call).toEqual(CALL_HEADERS)
    expect(pane.runs).toEqual(RUN_HEADERS)
    expect(pane.events).toEqual(EVENT_HEADERS)
    // One scroller for each of the three tables, and none holds the drawing,
    // so the drawing and its hover are untouched.
    expect(pane.scrollers).toHaveLength(3)
    expect(pane.scrollers.some(holdsSvg)).toBe(false)
  }

  // Down to its floor each table fits the pane (with a cell to spare), so it does
  // not scroll; the floors are no wider than the 65 columns people run the pane at.
  for (const columns of [120, 80, 65]) {
    const { scrollers } = await paneAt(columns)
    expect(scrollers.map(rowWidth).every(width => width <= columns - 1)).toBe(true)
  }
  expect(rowWidth((await paneAt(65)).scrollers[0])).toBe(64)
  // Below it, each table keeps its floor width, wider than the pane: it scrolls.
  const small = await paneAt(40)
  expect(rowWidth(small.scrollers[0])).toBe(CALL_FLOOR - 1)
  expect(rowWidth(small.scrollers[1])).toBe(RUN_FLOOR - 1)
  expect(rowWidth(small.scrollers[2])).toBe(EVENT_FLOOR - 1)
  expect(rowWidth(small.scrollers[0])).toBeGreaterThan(40 - 1)

  // A long event name is cut to its column, which has a floor, in the narrowest pane too.
  const narrow = await paneAt(32)
  const events = narrow.texts.slice(narrow.texts.indexOf('Hook events'))
  expect(events.every(one => one.length <= EVENT_MIN - 1)).toBe(true)
})

// ---- Model use and permission checks (Phase 4b) ----------------------------------

const STEP_INPUT = { turnId: 't1', index: 0, model: 'claude-opus-5-5', effort: 'high', messageCount: 3 } as const
const STEP_RESPONSE = {
  turnId: 't1',
  index: 0,
  answer: 'hi',
  toolUses: [],
  stopReason: 'end_turn',
  usage: {
    input_tokens: 100,
    output_tokens: 50,
    cache_read_input_tokens: 900,
    cache_creation_input_tokens: 0,
    model: 'claude-opus-5-5',
  },
} as const

// Runs one model request through the engine to its end, returning the
// chunks it yielded and the response it returned.
async function runStep($: Engine, input: Parameters<Engine['turn']['step']>[0] = STEP_INPUT) {
  const stream = $.turn.step(input)
  const chunks: unknown[] = []
  for (;;) {
    const next = await stream.next()
    if (next.done === true) return { chunks, response: next.value }
    chunks.push(next.value)
  }
}

// What the drawing's SVG says, once the pane is mounted.
async function drawingSource($: Engine): Promise<string> {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawing = (await ui.findAll({ type: 'Svg' })).find(one => String(one.props.alt).startsWith('The Viz:'))
  const source = String(drawing?.props.source)
  await ui.unmount()

  return source
}

test('the plate keeps one size from the first Node to the 200th: the view box never changes while Nodes arrive', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo nodes')
  const sizes = new Set<string>()
  for (let t = 0; t < 4_500; t += 250) {
    await clock.advance(250)
    const source = await drawingSource($)
    const box = /viewBox="([^"]+)"/.exec(source)?.[1]
    // The width and height only: where the view starts follows the same ring.
    if (box !== undefined) sizes.add(box.split(' ').slice(2).map(one => Number(one).toFixed(1)).join(' '))
  }
  expect([...sizes]).toHaveLength(1)
})

test('a model request passes through unchanged: the same event goes down, the same chunks and response come back', async ($, on) => {
  world(on)
  const seen: unknown[] = []
  const chunk = { kind: 'text', index: 0, text: 'hi' }
  on('turn.step', async function* (_, e) {
    seen.push(e)
    yield chunk as never
    return STEP_RESPONSE as never
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, '')

  const { chunks, response } = await runStep($)

  expect(seen).toHaveLength(1)
  expect(seen[0]).toEqual(expect.objectContaining({ model: 'claude-opus-5-5', messageCount: 3 }))
  expect(chunks).toEqual([chunk])
  expect(response).toEqual(STEP_RESPONSE)
})

test('a thrown recording error in the step hook never reaches the session', async ($, on) => {
  world(on)
  // A saved record that is not a record: recording from it throws.
  on('state.get', { key: 'models' }, () => ({
    value: { value: { shape: 'models-1', value: { models: {}, totals: null } }, version: 1 },
  }))
  on('turn.step', async function* () {
    return STEP_RESPONSE as never
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const { response } = await runStep($)

  expect(response).toEqual(STEP_RESPONSE)
  expect(stat(await viz($, 'stats'), 'recording errors') >= 1).toBe(true)
})

test('a model request fills its Node, its hover and the self-meter, and a step with no usage counts with no tokens', async ($, on) => {
  const { clock } = world(on)
  let answer: unknown = STEP_RESPONSE
  on('turn.step', async function* () {
    return answer as never
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, '')

  await runStep($)
  answer = { ...STEP_RESPONSE, index: 1, usage: null, stopReason: null }
  await runStep($, { ...STEP_INPUT, index: 1 })
  await clock.advance(3_000)

  const source = await drawingSource($)
  expect(source).toContain('claude-opus-5-5: 2 requests; in 100, out 50')
  const text = await viz($, 'stats')
  expect(stat(text, 'model requests')).toBe(2)
  expect(stat(text, 'tokens', 0)).toBe(100)
  expect(stat(text, 'tokens', 1)).toBe(50)
})

test('a permission check passes through unchanged, allow or ask or deny, and fills its tool Node and the self-meter', async ($, on) => {
  const { clock } = world(on)
  const verdicts = [
    { decision: 'allow' },
    { decision: 'ask', reason: 'needs you' },
    { decision: 'deny', reason: 'no way', rule: 'Bash(rm:*)' },
  ] as const
  let at = 0
  on('tool.check', () => verdicts[at++ % verdicts.length] as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, '')

  const got = [
    await $.tool.check({ tool: 'Bash', input: { command: 'ls' } }),
    await $.tool.check({ tool: 'Bash', input: { command: 'ls' } }),
    await $.tool.check({ tool: 'Bash', input: { command: 'rm x' } }),
  ]
  await clock.advance(3_000)

  expect(got).toEqual([...verdicts])
  const drawn = await drawingSource($)
  expect(drawn).toContain('Bash: 1 allowed, 1 asked, 1 denied')
  // A tool that was denied once is tinted red (hue 0).
  expect(drawn).toContain('fill:hsl(0 65% 48%)')
  expect(stat(await viz($, 'stats'), 'permission checks')).toBe(3)
})

test('a thrown recording error in the permission hook never reaches the session', async ($, on) => {
  world(on)
  on('state.get', { key: 'perms' }, () => ({
    value: { value: { shape: 'perms-1', value: { tools: null } }, version: 1 },
  }))
  on('tool.check', () => ({ decision: 'deny', reason: 'no' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(await $.tool.check({ tool: 'Bash', input: {} })).toEqual({ decision: 'deny', reason: 'no' })
  expect(stat(await viz($, 'stats'), 'recording errors') >= 1).toBe(true)
})

// ---- The pane ------------------------------------------------------------------

test('/session-viz opens the pane and draws the Viz as an interactive SVG; /session-viz again closes it', async ($, on) => {
  const { clock, open } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect(await viz($, '')).toBe('Viz opened.')
  await viz($, 'demo')
  await clock.advance(1_500)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The drawing, not the blank image that holds its room or a Pulse layer.
  const svg = (await ui.findAll({ type: 'Svg' })).find(one => String(one.props.alt).startsWith('The Viz:'))
  expect(svg?.props.isInteractive).toBe(true)
  // Both sizes are named in pixels: 80 columns at 8.6 px, and a height in the
  // drawing's proportions (never the 150 px box an unsized SVG falls into).
  expect(svg?.props.width).toBe(688)
  expect(Number(svg?.props.height) > 150).toBe(true)
  expect(String(svg?.props.source).startsWith('<svg')).toBe(true)
  // The drawing holds no Pulses; they ride in their own layers over it, at
  // the same size, so they line up.
  expect(String(svg?.props.source).includes('<animateMotion')).toBe(false)
  const pulseLayers = (await ui.findAll({ type: 'Svg' })).filter(one => one.props.alt === 'Pulses')
  expect(pulseLayers.length > 0).toBe(true)
  for (const layer of pulseLayers) {
    expect(String(layer.props.source).includes('<animateMotion')).toBe(true)
    expect(layer.props.width).toBe(688)
  }
  await ui.unmount()

  expect(await viz($, '')).toBe('Viz closed. Activity is still collected.')
  expect(open.has(PANE_ID)).toBe(false)
})

test('new drawings stack over the rest drawing (at most three) and settle to it alone once the drawing rests', async ($, on) => {
  const { clock, opens } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo rate')
  // The pane itself is left to the app's own background; each drawing paints
  // its own opaque backdrop (below) so the ones stacked under it do not show.
  expect(opens[0]).toEqual(expect.objectContaining({ backgroundColor: 'transparent' }))

  // Mid-stream several drawings are stacked, each one opaque: a backdrop
  // before anything else, or their floors and halos add up and the pane
  // darkens and lightens as drawings arrive and settle.
  await clock.advance(3_000)
  const busy = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawingsOf = async (ui: typeof busy) =>
    (await ui.findAll({ type: 'Svg' })).filter(one => String(one.props.alt).startsWith('The Viz:'))
  const stacked = await drawingsOf(busy)
  // The rest drawing, and up to three newer ones over it.
  expect(stacked.length >= 2 && stacked.length <= 4).toBe(true)
  for (const layer of stacked) {
    const source = String(layer.props.source)
    expect(source.match(/<rect [^>]*class="pn"\/>/g)).toHaveLength(1)
    expect(source.indexOf('class="pn"')).toBeLessThan(source.indexOf('<circle'))
  }
  // While busy, every Box laid over the rest drawing holds a drawing or a
  // Pulse layer itself: no empty Box spans the pane to steal the pointer.
  for (const box of await busy.findAll({ type: 'Box' })) {
    if (box.props.position === 'absolute') expect(box.children.some(child => (child as { type?: string }).type === 'Svg')).toBe(true)
  }
  await busy.unmount()

  // After the stream ends and the drawing rests, one is left: every Pulse
  // layer is gone once its Pulses landed.
  for (let t = 0; t < 40_000; t += 100) await clock.advance(100)
  const rested = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await drawingsOf(rested)).toHaveLength(1)
  // No Pulse layer is left once its Pulses landed.
  expect((await rested.findAll({ type: 'Svg' })).filter(one => one.props.alt === 'Pulses')).toHaveLength(0)
  // The rest drawing is in the flow (it holds the room and takes the
  // pointer); every newer one is laid over it. None ever moves into or out
  // of the flow, which made the desktop reload it, and the drawing blink.
  // Once rested nothing at all is laid over it: the desktop sets no
  // `pointer-events: none`, so any Box over it would take the hover.
  for (const box of await rested.findAll({ type: 'Box' })) {
    expect(box.props.position).not.toBe('absolute')
  }
  await rested.unmount()
})

test('the terminal, which has no Svg, says the Viz needs the desktop app', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect((await ui.find({ type: 'Text' }))?.text).toBe('The Viz needs the desktop app.')
  await ui.unmount()
})

// ---- Stress scenarios and budgets -----------------------------------------------

// Runs a demo with the pane open, moving the clock in 100 ms steps (the way
// real time would reach the timers), and returns `/session-viz stats` at the end.
async function runDemo(
  $: Engine,
  clock: ReturnType<typeof mock.clock>,
  scenario: string,
  forMs: number,
): Promise<string> {
  await viz($, '')
  await viz($, 'stats reset')
  await viz($, `demo ${scenario}`)
  for (let t = 0; t < forMs; t += 100) await clock.advance(100)

  return viz($, 'stats')
}

test('stress: 20 Activities per second for 30 s keeps redraws at or under 10 per second', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const text = await runDemo($, clock, 'rate', 31_000)
  console.log(`--- rate ---\n${text}`)

  expect(stat(text, 'events/s', 2)).toBe(1_200) // 600 starts and 600 ends
  expect(stat(text, 'redraws/s', 1) <= 10).toBe(true)
  expect(stat(text, 'recording errors')).toBe(0)
})

test('stress: 500 Activities in 2 s stay drawable, and Pulses over the cap are counted', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const text = await runDemo($, clock, 'flood', 3_000)
  console.log(`--- flood ---\n${text}`)

  expect(stat(text, 'events/s', 2)).toBe(1_000)
  expect(stat(text, 'redraws/s', 1) <= 10).toBe(true)
  expect(stat(text, 'SVG size') <= 128_000).toBe(true)
})

test('stress: 200 distinct Nodes are all drawn under the SVG limit', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const text = await runDemo($, clock, 'nodes', 5_000)
  console.log(`--- nodes ---\n${text}`)

  expect(stat(text, 'Nodes shown') >= 200).toBe(true)
  expect(stat(text, 'redraws/s', 1) <= 10).toBe(true)
  expect(stat(text, 'SVG size') <= 128_000).toBe(true)
  expect(text.includes('frozen: no')).toBe(true)
})

test('stress: a 10-minute idle run neither grows the saved state nor keeps redrawing', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await runDemo($, clock, 'burst', 15_000)
  // Let the Nodes finish dimming and the subagent Hubs finish fading.
  for (let t = 0; t < 70_000; t += 1_000) await clock.advance(1_000)
  const settled = await viz($, 'stats')

  for (let t = 0; t < 600_000; t += 1_000) await clock.advance(1_000)
  const later = await viz($, 'stats')
  console.log(`--- idle, settled ---\n${settled}\n--- idle, 10 min later ---\n${later}`)

  expect(stat(later, 'saved state')).toBe(stat(settled, 'saved state'))
  // The redraws line reads: lately, peak, budget, in all.
  expect(stat(later, 'redraws/s', 3)).toBe(stat(settled, 'redraws/s', 3))
})

test('with the pane closed nothing is drawn, though every Activity is still collected', async ($, on) => {
  const { clock } = world(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'stats reset')

  for (let i = 0; i < 200; i++) {
    await $.tool.call({ tool: 'Bash', command: `cmd${i % 10}` })
    if (i % 20 === 0) await clock.advance(100)
  }
  await clock.advance(2_000)
  const text = await viz($, 'stats')
  console.log(`--- closed ---\n${text}`)

  // Each call is two events of its own, the PreToolUse it raises is two more,
  // and so is the permission check (`tool.check`) it raises.
  expect(stat(text, 'events/s', 2)).toBe(1_200)
  expect(stat(text, 'redraws/s', 3)).toBe(0)
})

// The drawings, rest drawing first, as the pane is handed them.
const drawingsIn = <T extends { props: { alt?: unknown } }>(svgs: T[]): T[] =>
  svgs.filter(one => String(one.props.alt).startsWith('The Viz:'))
const advanceTo = async (clock: ReturnType<typeof mock.clock>, ms: number) => {
  while (clock.now() - START < ms) await clock.advance(50)
}

test("subagents get a label each under the Agents badge, their calls ride the one Hub, and the table names them", async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')

  // Both subagents (Explore at 4.6 s, general-purpose under it at 6.1 s) are
  // working: one Hub still, and a glowing label for each.
  await advanceTo(clock, 7_000)
  const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const [rest, ...over] = drawingsIn(await after.findAll({ type: 'Svg' }))
  const newest = String((over[over.length - 1] ?? rest)?.props.source)
  expect(newest.split('url(#sH)').length - 1).toBe(1)
  for (const name of ['Explore', 'general-purpose']) {
    expect(newest).toMatch(new RegExp(`<g class="a c\\d" opacity="1"[^>]*><title>${name}: working</title>`))
  }
  expect(newest).toContain('class="gl"')
  // No two drawings ever carry the very same text: the desktop seemed to show
  // only one of a matching pair, which froze the drawing in the pane.
  const sources = [rest, ...over].map(one => String(one?.props.source))
  expect(new Set(sources).size).toBe(sources.length)
  // The table under the drawing names the subagent that made each call.
  const texts = (await after.findAll({ type: 'Text' })).map(one => one.text)
  expect(texts).toContain('Explore')
  expect(texts).toContain('general-purpose')
  await after.unmount()

  // Long after both are done, their labels have faded away.
  await advanceTo(clock, 30_000)
  const late = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const settled = drawingsIn(await late.findAll({ type: 'Svg' }))
  expect(String(settled[settled.length - 1]?.props.source)).not.toContain('<g class="a ')
  await late.unmount()
})

test('a new Node is drawn hidden until its outbound Pulse reaches it', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')
  // The first Activity (the model call) has started; its Pulse is out.
  await advanceTo(clock, 200)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawings = drawingsIn(await ui.findAll({ type: 'Svg' }))
  const newest = String(drawings[drawings.length - 1]?.props.source)
  expect(newest).toContain('<g class="n h" opacity="0" style="animation:r 250ms')
  // Its shadow waits with it: no shadow of a sphere not yet there.
  expect(newest).toMatch(/<ellipse [^>]* opacity="0" style="animation:r 250ms/)
  const pulseLayers = (await ui.findAll({ type: 'Svg' })).filter(one => one.props.alt === 'Pulses')
  expect(pulseLayers.length > 0).toBe(true)
  await ui.unmount()
})

test('/session-viz reset clears the pane back to empty and stops a running demo; Activity is collected again', async ($, on) => {
  const { clock } = world(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')
  await advanceTo(clock, 6_000)

  expect(await viz($, 'reset')).toContain('reset')
  // Well past the demo's end: had it gone on, its later Nodes would be here.
  await advanceTo(clock, 20_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawings = drawingsIn(await ui.findAll({ type: 'Svg' }))
  for (const drawing of drawings) {
    expect(String(drawing.props.source)).not.toContain('class="n')
    expect(String(drawing.props.source)).not.toContain('<g class="a ')
  }
  const texts = (await ui.findAll({ type: 'Text' })).map(one => one.text)
  expect(texts).not.toContain('Call')
  await ui.unmount()

  // A new call after the reset is drawn and listed as usual.
  await viz($, 'hooks on')
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  await advanceTo(clock, 22_000)
  const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // A Shell call is named by its command, so `git status` is listed as `git`.
  const all = (await after.findAll({ type: 'Text' })).map(one => one.text)
  // The Hooks lists come after the call table; the call's own PreToolUse is in them.
  expect(all).toContain('Hook events')
  expect(all).toContain('PreToolUse')
  const rows = all.slice(0, 16)
  // The header, then that one call alone: nothing from before the reset.
  // The time is the mocked clock plus a little real time, so it may read a ms or two.
  expect(rows.slice(9, 12)).toEqual(['Shell', 'git', 'main'])
  // A tool call has no tokens of its own: a dash under In and Out.
  expect(rows.slice(12, 14)).toEqual(['–', '–'])
  expect(rows[14]).toMatch(/^\d ms$/)
  expect(rows[15]).toBe('ok')
  // A quick call's time and its ok are both green.
  const cells = await after.findAll({ type: 'Text' })
  expect(cells[14]?.props.color).toBe(OK_COLOR)
  expect(cells[15]?.props.color).toBe(OK_COLOR)
  await after.unmount()
})

test('while things arrive the view only grows, so the plate never zooms in and out frame by frame', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')

  let last: number[] | null = null
  for (let t = 200; t <= 12_000; t += 100) {
    await advanceTo(clock, t)
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const drawings = drawingsIn(await ui.findAll({ type: 'Svg' }))
    const source = String(drawings[drawings.length - 1]?.props.source ?? '')
    await ui.unmount()
    const box = /viewBox="([^"]+)"/.exec(source)?.[1]?.split(' ').map(Number)
    if (box === undefined) continue
    if (last !== null) {
      // Left and top never move in, width and height never shrink.
      expect(box[0]!).toBeLessThanOrEqual(last[0]! + 0.05)
      expect(box[1]!).toBeLessThanOrEqual(last[1]! + 0.05)
      expect(box[2]!).toBeGreaterThanOrEqual(last[2]! - 0.05)
      expect(box[3]!).toBeGreaterThanOrEqual(last[3]! - 0.05)
    }
    last = box
  }
})

test('nothing is drawn before the first Activity, so the first drawing never zooms out from an empty one', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, '')
  await advanceTo(clock, 2_000)
  const empty = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(drawingsIn(await empty.findAll({ type: 'Svg' }))).toHaveLength(0)
  await empty.unmount()

  await viz($, 'demo')
  await advanceTo(clock, 2_200)
  const first = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawings = drawingsIn(await first.findAll({ type: 'Svg' }))
  // The first drawing holds the Hub and its ring, and does not zoom at all.
  expect(String(drawings[0]?.props.source)).not.toContain('attributeName="viewBox"')
  await first.unmount()
})

import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

// The kit runs tests with a console; the mod's own typings have none.
declare const console: { log: (...parts: unknown[]) => void }

// Runs `/viz <args>` as the person typing it would.
const viz = async ($: Engine, args: string): Promise<string> =>
  (
    await $.command.run({
      command: 'viz',
      args,
      origin: { kind: 'composer' },
      presentation: { isFullscreen: true, columns: 160 },
    })
  ).text ?? ''

// Engine-level tests: the hooks module runs against the engine itself, and the
// test's own hooks stand for what lies beneath the mod (the tools, the pane
// host, the clock). Each is named for what it proves.

const PANE_ID = 'session-activity-viz'
const START = 1_700_000_000_000

// What sits beneath the mod in every test: a mocked clock, a pane host that
// remembers what is open, and a command registry that accepts /viz.
function world(on: On) {
  const clock = mock.clock(on, { now: START })
  const open = new Set<string>()
  const opens: unknown[] = []
  on('command.register', () => ({ value: { command: 'viz' } }))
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
  plugin: 'session-activity-viz',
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

// One line of `/viz stats`, by its label, as a number.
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
    value: { value: { shape: 'model-1', value: { hubs: 7, inFlight: {}, maxNodes: 300 } }, version: 1 },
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

// ---- The pane ------------------------------------------------------------------

test('/viz opens the pane and draws the Viz as an interactive SVG; /viz again closes it', async ($, on) => {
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
  // The pane is opened on the colour every drawing is filled with.
  expect(opens[0]).toEqual(expect.objectContaining({ backgroundColor: '#251a14' }))

  // Mid-stream several drawings are stacked, each one opaque.
  await clock.advance(3_000)
  const busy = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const drawingsOf = async (ui: typeof busy) =>
    (await ui.findAll({ type: 'Svg' })).filter(one => String(one.props.alt).startsWith('The Viz:'))
  const stacked = await drawingsOf(busy)
  // The rest drawing, and up to three newer ones over it.
  expect(stacked.length >= 2 && stacked.length <= 4).toBe(true)
  for (const layer of stacked) expect(String(layer.props.source)).toContain('<rect ')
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
  for (const box of await rested.findAll({ type: 'Box' })) {
    if (String(box.key ?? '').startsWith('rest-')) expect(box.props.position).toBe('relative')
    if (String(box.key ?? '').startsWith('frame-')) expect(box.props.position).toBe('absolute')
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
// real time would reach the timers), and returns `/viz stats` at the end.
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

  expect(stat(text, 'events/s', 2)).toBe(400)
  expect(stat(text, 'redraws/s', 3)).toBe(0)
})

// The drawings, rest drawing first, as the pane is handed them.
const drawingsIn = <T extends { props: { alt?: unknown } }>(svgs: T[]): T[] =>
  svgs.filter(one => String(one.props.alt).startsWith('The Viz:'))
const advanceTo = async (clock: ReturnType<typeof mock.clock>, ms: number) => {
  while (clock.now() - START < ms) await clock.advance(50)
}

test('as subagents open below, the rest drawing (which holds the room) grows with them at once', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await viz($, 'demo')

  await advanceTo(clock, 4_000)
  const before = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const mainOnly = Number((drawingsIn(await before.findAll({ type: 'Svg' })))[0]?.props.height)
  await before.unmount()

  // Both subagents (a1 at 4.6 s, a2 under it at 6.1 s) are in, and the room
  // is tall enough for them, not cut off at the main Hub's height.
  await advanceTo(clock, 7_000)
  const after = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const [rest, ...over] = drawingsIn(await after.findAll({ type: 'Svg' }))
  expect(String(rest?.props.source).split('url(#sH)').length - 1).toBe(3)
  expect(Number(rest?.props.height)).toBeGreaterThan(mainOnly * 1.5)
  for (const layer of over) expect(Number(layer.props.height)).toBe(Number(rest?.props.height))
  // No two drawings ever carry the very same text: the desktop seemed to show
  // only one of a matching pair, which froze the drawing in the pane.
  const sources = [rest, ...over].map(one => String(one?.props.source))
  expect(new Set(sources).size).toBe(sources.length)
  await after.unmount()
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
  const pulseLayers = (await ui.findAll({ type: 'Svg' })).filter(one => one.props.alt === 'Pulses')
  expect(pulseLayers.length > 0).toBe(true)
  await ui.unmount()
})

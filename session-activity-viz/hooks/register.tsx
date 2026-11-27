import { atom, read, update } from 'claude-code'
import type { Hook, Register } from 'claude-code'

import type { Frame } from '../types'
import { toActivity } from './lib/activity'
import type { ToolCall } from './lib/activity'
import { SCENARIOS, isScenario, lengthOf, script } from './lib/demo'
import type { Scenario, Step } from './lib/demo'
import { GEOMETRY, layout } from './lib/layout'
import {
  createMeter,
  noteEvent,
  noteHandler,
  noteRedraw,
  p95,
  perSecond,
} from './lib/meter'
import {
  createModel,
  endHub,
  finish,
  record,
  snapshot,
  spawnHub,
  sweep,
} from './lib/model'
import type { Model, Result } from './lib/model'
import { createPulses, play, request } from './lib/pulses'
import type { PulseState } from './lib/pulses'
import { PALETTE, SVG_LIMIT, buildSvg } from './lib/svg'

// The wiring of the Viz. Every tunable lives here; the logic it calls is pure
// and lives in ./lib. Every hook is passive (ADR-0001): it records, swallows
// any error of its own, and hands the engine the event it was given.

// ---- Tunables ---------------------------------------------------------------

// The drawing's colours. Any key of PALETTE may be changed here.
const COLORS: typeof PALETTE = { ...PALETTE }

// Changes to the layout's geometry, applied once at load. `halfWedge` is read
// when layout.ts loads, so it is changed there instead.
const GEOMETRY_OVERRIDES: Partial<typeof GEOMETRY> = {
  // Subagent Hubs sit this much nearer their parent (200 in layout.ts): a
  // far-off subagent made the whole drawing, main Hub included, small.
  reachStep: 40,
  // Nodes start farther from the Hub (70 in layout.ts) and sit farther apart
  // (26), so they spread over the floor instead of crowding the Hub.
  firstRow: 100,
  pitch: 34,
}
Object.assign(GEOMETRY, GEOMETRY_OVERRIDES)

const DRAWING = {
  // The share of the pane's width the drawing takes, centred. As it grows
  // it is scaled down to keep to this share.
  fill: 0.95,
  // CSS pixels per column of the pane. The pane says its width in columns
  // only, and the desktop draws the SVG at the pixel size it is given.
  // Measured on the desktop: 102 columns were about 890 px (8.7 a column);
  // kept just under, so the SVG is never wider than the pane.
  pxPerColumn: 8.6,
}

const BUDGET = {
  // A handler (the work a hook adds before the session goes on), 95th percentile.
  handlerP95Ms: 2,
  // The p95 is judged only once this many handler times are kept.
  minSamples: 50,
  // Pane redraws, at most, per second.
  redrawsPerSecond: 10,
}

const TIMING = {
  // While the pane is open, the drawing is refreshed this often with no new
  // Activity, so Nodes dim and finished subagents fade. An unchanged drawing
  // is not sent again.
  idleTickMs: 1_000,
  // While the pane is closed, the model is saved to `$.state` at most this often.
  closedSaveMs: 1_000,
  // How often a running demo looks for steps that are due.
  demoTickMs: 25,
  // The desktop shows each new SVG in a fresh frame, blank until it loads. So
  // the latest few are stacked, newest on top: a loading one shows the last
  // one through it rather than a blink. This many are kept at most ...
  layers: 3,
  // ... and once no new one has come for this long, the ones under the top
  // are dropped, so an old drawing never shows past the edge of a new one.
  settleMs: 600,
}

// ---- State ------------------------------------------------------------------

const PANE = 'session-activity-viz'
const TITLE = 'Viz'

// Bump a tag when the code's idea of the value changes: a value stored under
// another tag (by an older version, which outlives a reload) reads as initial.
const modelAtom = atom(
  { plugin: 'session-activity-viz', key: 'model' } as const,
  createModel(),
  { shape: 'model-1' },
)
const pulsesAtom = atom(
  { plugin: 'session-activity-viz', key: 'pulses' } as const,
  createPulses(),
  { shape: 'pulses-1' },
)
const frameAtom = atom(
  { plugin: 'session-activity-viz', key: 'frame' } as const,
  { layers: [], banner: null } as Frame,
  { shape: 'frame-3' },
)

type Host = Parameters<Hook<'session.start'>>[0]
type Timer = ReturnType<Host['clock']['after']>

// What happened, as the handler applies it: a demo step without its time.
type Applied =
  | Omit<Extract<Step, { kind: 'start' }>, 'at'>
  | Omit<Extract<Step, { kind: 'end' }>, 'at'>
  | Omit<Extract<Step, { kind: 'spawn' }>, 'at'>
  | Omit<Extract<Step, { kind: 'endHub' }>, 'at'>

// The working copy. `$.state` holds the saved copy, written by `flush`, which
// is what a reload of this module starts from.
let model: Model = createModel()
let pulses: PulseState = createPulses()

let isOpen = false
// The budget that froze the drawing, said in words; null while drawing.
let frozen: string | null = null
let lastFrame: Frame = { layers: [], banner: null }
let settleTimer: Timer | null = null
// The pane's width in columns when it was last drawn, for `/viz stats`. A
// module variable: a drawing may not write `$.state`.
let paneColumns: number | null = null
let lastFlushAt = -Infinity
let lastSaveAt = -Infinity
let flushTimer: Timer | null = null
let idleTimer: Timer | null = null
let demo: { timer: Timer; scenario: Scenario } | null = null
let runs = 0
let meter = createMeter(0)
let drawn = { chars: 0, nodes: 0, merged: 0, hubs: 0, playing: 0 }
let recordingErrors = 0
let lastError: string | null = null

// The clock, read from `$.clock` at each timer and session start, and carried
// forward in between by `performance.now()`, so a handler never waits for it.
let clockAt = { clock: 0, perf: 0 }
const now = (): number => clockAt.clock + (performance.now() - clockAt.perf)
async function sync($: Host): Promise<number> {
  clockAt = { clock: await $.clock.now(), perf: performance.now() }

  return clockAt.clock
}

const noteError = (error: unknown): void => {
  recordingErrors++
  lastError = String(error instanceof Error ? error.message : error).slice(0, 200)
}

// ---- Recording --------------------------------------------------------------

// The handler: what each hook (and each demo step) does with one Activity.
// Pure work on the working copy and nothing awaited, so it is all the time a
// hook adds, and that time is what the meter's p95 measures.
function ingest($: Host, change: Applied, at: number): void {
  const started = performance.now()
  try {
    switch (change.kind) {
      case 'start': {
        const { activity } = change
        model = record(model, activity, at)
        // No Pulses are asked for while nobody can see them.
        if (isOpen) {
          pulses = request(pulses, {
            id: activity.id,
            hub: activity.agentId ?? 'main',
            lane: activity.lane,
            key: activity.key,
            direction: 'out',
            failed: false,
          })
        }
        break
      }
      case 'end': {
        const was = model.inFlight[change.id]
        model = finish(model, change.id, change.result, at)
        if (isOpen && was !== undefined) {
          pulses = request(pulses, {
            id: change.id,
            hub: was.hub,
            lane: was.lane,
            key: was.key,
            direction: 'in',
            failed: change.result === 'error',
          })
        }
        break
      }
      case 'spawn':
        model = spawnHub(model, change.hub, change.parent, at)
        break
      case 'endHub':
        model = endHub(model, change.hub, at)
        break
    }
    noteEvent(meter, at)
  } finally {
    noteHandler(meter, performance.now() - started)
  }
  schedule($)
}

// ---- Drawing ----------------------------------------------------------------

// Asks for a flush, no sooner than the redraw budget allows after the last
// one. Many Activities before then share that one flush.
function schedule($: Host): void {
  if (flushTimer !== null) return
  const since = isOpen ? lastFlushAt : lastSaveAt
  const gap = isOpen ? 1_000 / BUDGET.redrawsPerSecond : TIMING.closedSaveMs
  const wait = Math.max(0, since + gap - now())
  flushTimer = $.clock.after(Math.ceil(wait), () => {
    flushTimer = null
    flush($).catch(noteError)
  })
}

const sumLanes = (
  hubs: ReturnType<typeof snapshot>['hubs'],
  of: (lane: ReturnType<typeof snapshot>['hubs'][number]['lanes'][number]) => number,
): number => hubs.reduce((sum, hub) => sum + hub.lanes.reduce((n, lane) => n + of(lane), 0), 0)

// Builds the frame (only while the pane is open), and saves the model and
// Pulses to `$.state`.
async function flush($: Host): Promise<void> {
  const at = await sync($)
  // The timer was set from an estimate of the clock; the budget is held to
  // the clock itself, so a flush that came early waits for the rest.
  if (isOpen ? at - lastFlushAt < 1_000 / BUDGET.redrawsPerSecond : at - lastSaveAt < TIMING.closedSaveMs) {
    schedule($)
    return
  }
  lastFlushAt = at
  model = sweep(model, at)

  if (isOpen) {
    const played = play(pulses, at)
    pulses = played.state
    const top = lastFrame.layers[lastFrame.layers.length - 1]
    let svg = top?.svg ?? ''
    let aspect = top?.aspect ?? 1
    if (frozen === null) {
      const view = snapshot(model, at)
      const built = buildSvg(layout(view), played.frame, COLORS, { fill: DRAWING.fill })
      const slow = p95(meter)
      if (!built.ok) {
        frozen = `the SVG is ${count(built.chars)} characters, over the ${count(built.limit)} limit`
      } else if (
        slow !== null &&
        meter.handlerMs.length >= BUDGET.minSamples &&
        slow > BUDGET.handlerP95Ms
      ) {
        frozen = `handler p95 is ${ms(slow)}, over the ${BUDGET.handlerP95Ms} ms budget`
      } else {
        svg = built.svg
        aspect = built.aspect
        drawn = {
          chars: svg.length,
          nodes: sumLanes(view.hubs, lane => lane.nodes.length),
          merged: sumLanes(view.hubs, lane => lane.merged),
          hubs: view.hubs.length,
          playing: played.frame.length,
        }
      }
    }
    const banner =
      frozen === null ? null : `Frozen: ${frozen}. Collection goes on; /viz resumes drawing.`
    // An unchanged drawing is not sent again, so an idle pane costs nothing.
    if (svg !== (top?.svg ?? '') || banner !== lastFrame.banner) {
      const layers =
        svg === (top?.svg ?? '') || svg === ''
          ? lastFrame.layers
          : [...lastFrame.layers, { id: at, svg, aspect }].slice(-TIMING.layers)
      lastFrame = { layers, banner }
      noteRedraw(meter, at)
      await update($, frameAtom, () => lastFrame)
      settle($)
    }
  }

  lastSaveAt = at
  await update($, modelAtom, () => model)
  await update($, pulsesAtom, () => pulses)
}

// Once the drawing has rested, only the top layer is kept. Its key does not
// change, so the surface keeps its frame and nothing reloads.
function settle($: Host): void {
  settleTimer?.cancel()
  settleTimer = $.clock.after(TIMING.settleMs, () => {
    settleTimer = null
    if (lastFrame.layers.length <= 1) return
    lastFrame = { ...lastFrame, layers: lastFrame.layers.slice(-1) }
    update($, frameAtom, () => lastFrame).catch(noteError)
  })
}

const openPane = ($: Host) =>
  $.ui.open({ id: PANE, title: TITLE, backgroundColor: COLORS.background })

function opened($: Host): void {
  isOpen = true
  // Pulses asked for while closed would all start at once: start clean.
  pulses = { ...pulses, waiting: [] }
  idleTimer?.cancel()
  idleTimer = $.clock.every(TIMING.idleTickMs, () => schedule($))
  schedule($)
}

function closed(): void {
  isOpen = false
  idleTimer?.cancel()
  idleTimer = null
  pulses = { ...pulses, waiting: [], playing: [] }
}

const isShown = async ($: Host): Promise<boolean> =>
  (await $.ui.panes()).some(pane => pane.id === PANE)

// ---- Demo -------------------------------------------------------------------

async function startDemo($: Host, scenario: Scenario): Promise<number> {
  demo?.timer.cancel()
  const steps = script(scenario, `demo${++runs}`)
  const startedAt = await sync($)
  let cursor = 0
  let isBusy = false
  const timer = $.clock.every(TIMING.demoTickMs, () => {
    if (isBusy) return
    isBusy = true
    sync($)
      .then(at => {
        while (cursor < steps.length && steps[cursor]!.at <= at - startedAt) {
          const { at: _due, ...change } = steps[cursor++]!
          ingest($, change, at)
        }
        if (cursor >= steps.length) {
          timer.cancel()
          if (demo?.timer === timer) demo = null
        }
      })
      .catch(noteError)
      .finally(() => {
        isBusy = false
      })
  })
  demo = { timer, scenario }

  return lengthOf(steps)
}

// ---- Commands ---------------------------------------------------------------

const DEMOS = Object.keys(SCENARIOS).join('|')
const USAGE = [
  '/viz                  open or close the Viz (or resume a frozen one)',
  `/viz demo [${DEMOS}]  play made-up Activities (burst when none is named)`,
  '/viz stats [reset]    the self-meter, or start it again',
].join('\n')

const ms = (value: number): string => `${value.toFixed(2)} ms`
const count = (value: number): string => value.toLocaleString('en-US')

function stats(at: number): string {
  const slow = p95(meter)
  const seconds = ((at - meter.startedAt) / 1_000).toFixed(1)
  const playing = demo === null ? '' : `, demo "${demo.scenario}" playing`
  const saved = JSON.stringify(model).length + JSON.stringify(pulses).length

  return [
    `Viz self-meter, ${seconds} s since it was reset; pane ${isOpen ? 'open' : 'closed'}${playing}`,
    `handler p95: ${slow === null ? 'no samples yet' : ms(slow)} over ${meter.handlerMs.length} samples (budget ${BUDGET.handlerP95Ms} ms)`,
    `events/s: ${perSecond(meter.events, at, meter.startedAt).toFixed(1)} lately, peak ${meter.peakEventsPerSecond} in one second, ${count(meter.totalEvents)} in all`,
    `redraws/s: ${perSecond(meter.redraws, at, meter.startedAt).toFixed(1)} lately, peak ${meter.peakRedrawsPerSecond} in one second (budget ${BUDGET.redrawsPerSecond}), ${count(meter.totalRedraws)} in all`,
    `SVG size: ${count(drawn.chars)} characters (limit ${count(SVG_LIMIT)})`,
    `pane width: ${paneColumns === null ? 'not drawn yet' : `${paneColumns} columns, drawn ${Math.round(paneColumns * DRAWING.pxPerColumn)} px wide`}`,
    `Nodes shown: ${drawn.nodes}, merged: ${drawn.merged}, Hubs: ${drawn.hubs}`,
    `Pulses playing: ${drawn.playing}, dropped: ${pulses.dropped}`,
    `saved state: ${count(saved)} characters, ${Object.keys(model.inFlight).length} Activities in flight`,
    `recording errors: ${recordingErrors}${lastError === null ? '' : ` (last: ${lastError})`}`,
    `frozen: ${frozen ?? 'no'}`,
  ].join('\n')
}

async function toggle($: Host): Promise<string> {
  const shown = await isShown($)
  if (frozen !== null) {
    const was = frozen
    frozen = null
    meter.handlerMs = []
    if (!shown) await openPane($)
    opened($)

    return `Viz resumed (it was frozen: ${was}).`
  }
  if (shown) {
    await $.ui.close({ id: PANE })
    closed()

    return 'Viz closed. Activity is still collected.'
  }
  const result = await openPane($)
  opened($)

  return result.isPlaced ? 'Viz opened.' : `The Viz is waiting for room to open (${result.reason}).`
}

async function command($: Host, args: string): Promise<string> {
  const [word = '', arg = ''] = args.trim().split(/\s+/)
  if (word === '') return toggle($)

  if (word === 'demo') {
    const scenario = arg === '' ? 'burst' : arg
    if (!isScenario(scenario)) return `There is no demo "${arg}". The demos: ${DEMOS}.`
    if (!(await isShown($))) await openPane($)
    if (!isOpen) opened($)
    const length = await startDemo($, scenario)

    return `Playing demo "${scenario}": ${SCENARIOS[scenario]}, ${(length / 1_000).toFixed(1)} s.`
  }

  if (word === 'stats') {
    const at = await sync($)
    if (arg === 'reset') {
      meter = createMeter(at)

      return 'The Viz self-meter starts again now.'
    }

    return stats(at)
  }

  return USAGE
}

// ---- Hooks ------------------------------------------------------------------

const resultOf = (ran: { deny?: string; isError?: boolean }): Result =>
  ran.deny !== undefined || ran.isError === true ? 'error' : 'ok'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({
        name: 'viz',
        description: 'Open or close the Viz, play a demo, or show its self-meter',
        argumentHint: '[demo [burst|rate|flood|nodes] | stats [reset]]',
      })
    } catch (error) {
      noteError(error)
    }
    try {
      meter = createMeter(await sync($))
      // A reload starts from what was saved.
      model = await read($, modelAtom)
      pulses = await read($, pulsesAtom)
      lastFrame = await read($, frameAtom)
      if (await isShown($)) opened($)
    } catch (error) {
      noteError(error)
    }

    return next(e)
  })

  // Passive: the call goes on exactly as it came, and its result comes back
  // exactly as the engine gave it. A recording error is counted, never thrown.
  on('tool.call', async ($, e, next) => {
    let id: string | null = null
    try {
      const activity = toActivity(e as unknown as ToolCall)
      if (activity !== null) {
        ingest($, { kind: 'start', activity }, now())
        id = activity.id
      }
    } catch (error) {
      noteError(error)
    }
    const ran = await next(e)
    try {
      if (id !== null) ingest($, { kind: 'end', id, result: resultOf(ran) }, now())
    } catch (error) {
      noteError(error)
    }

    return ran
  }).catch(($, e, next) => next(e))
  // Should the hook itself fail, `next(e)` runs the call, or replays what it
  // already settled to: the session never sees the Viz's failure.

  // The person's close mark closes the pane; the Viz stops drawing until /viz.
  on('ui.close', ($, e, next) => {
    if (e.id === PANE) closed()

    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'viz' }, async ($, e) => {
    try {
      return { text: await command($, e.args) }
    } catch (error) {
      noteError(error)

      return { text: `The Viz hit an error: ${lastError}` }
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const frame = await read($, frameAtom)
    if (e.surface === 'terminal') {
      const { Text } = $.ui.resolve(e)

      return <Text dimColor>The Viz needs the desktop app.</Text>
    }
    const { Box, Text, Svg } = $.ui.resolve(e)
    paneColumns = e.props.bodyColumns
    // The desktop draws an SVG at the pixel size it is given, and without one
    // falls back to a 150 px tall box, so both sizes are named.
    const width = Math.max(100, Math.round(e.props.bodyColumns * DRAWING.pxPerColumn))

    return (
      <Box flexDirection="column">
        {frame.banner !== null && <Text bold>{frame.banner}</Text>}
        {frame.layers.length === 0 ? (
          <Text dimColor>No Activity yet. Try /viz demo.</Text>
        ) : (
          // The oldest layer holds the room; each newer one is painted over it.
          // Each is keyed by when it was made, so a layer the surface already
          // shows keeps its frame from one draw to the next.
          <Box>
            {frame.layers.map((layer, index) => (
              <Box
                key={`frame-${layer.id}`}
                position={index === 0 ? 'relative' : 'absolute'}
                top={0}
                left={0}
              >
                <Svg
                  source={layer.svg}
                  width={width}
                  height={Math.max(60, Math.round(width * layer.aspect))}
                  alt="The Viz: the session's Activity, drawn as Pulses along Strands"
                  isInteractive
                />
              </Box>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}

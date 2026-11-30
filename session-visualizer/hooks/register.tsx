import { atom, read, update } from 'claude-code'
import type { Hook, Register } from 'claude-code'

import type { Frame, HookBook as SavedBook, Layer, ModelBook as SavedModels, PermBook as SavedPerms } from '../types'
import { toActivity } from './lib/activity'
import type { ToolCall } from './lib/activity'
import { SCENARIOS, isScenario, lengthOf, script } from './lib/demo'
import type { Scenario, Step } from './lib/demo'
import { GEOMETRY, layout, scaleAbout } from './lib/layout'
import {
  createMeter,
  noteEvent,
  noteHandler,
  noteRedraw,
  p95,
  perSecond,
} from './lib/meter'
import {
  MAIN,
  createModel,
  endAgent,
  finish,
  record,
  setHover,
  setTokens,
  snapshot,
  spawnAgent,
  sweep,
} from './lib/model'
import type { Model, Result } from './lib/model'
import type { Bounds, Point } from './lib/layout'
import { applyPivot, holdPivot, pivotTarget } from './lib/pivot'
import type { PivotTuning } from './lib/pivot'
import { fanTarget, holdFan } from './lib/fan'
import type { FanTuning } from './lib/fan'
import { createMotion } from './lib/tween'
import type { MotionTuning, Tween } from './lib/tween'
import { PULSE, createPulses, play, request } from './lib/pulses'
import type { PulseState } from './lib/pulses'
import { PALETTE, SVG_LIMIT, VIEW, buildPulseSvg, buildSvg, ringCentre, ringRadius, unionBounds, viewBounds } from './lib/svg'
import type { Reveal } from './lib/svg'
import {
  ERROR_COLOR,
  EVENT_COLUMNS,
  HOOK_COLUMNS,
  OK_COLOR,
  eventColumns,
  heatColor,
  runColumns,
  tokenText,
  tookColor,
} from './lib/table'
import {
  createBook,
  eventRows,
  forWhat,
  heatOf,
  hoverFor,
  limitsFrom,
  noteRun,
  outcomeOf,
  worstRows,
} from './lib/hooktiming'
import type { HookBook, HookRun, Limits } from './lib/hooktiming'
import { createModelBook, hoverForModel, hoverForTotals, noteStep, totalsLine, usageFrom } from './lib/modeluse'
import type { ModelBook } from './lib/modeluse'
import { createPermBook, hoverForTool, notePermission, permKey, tintOf, verdictFrom } from './lib/permissions'
import type { PermBook } from './lib/permissions'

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
  // Each Node is pushed out along its strand by up to 2.5 rows past its own,
  // and nudged sideways, by its key (0 in layout.ts): scattered, not in rows.
  scatter: 2.5,
}
Object.assign(GEOMETRY, GEOMETRY_OVERRIDES)

// How fast a Pulse travels, against the 500 ms each way in pulses.ts: 0.4 is
// 40% of that speed, so each way takes about 1250 ms. (Was 0.3, 1667 ms; sped
// up by a third because Pulses outlasted the calls they showed.)
const PULSE_SPEED = 0.4
Object.assign(PULSE, { travelMs: Math.round(500 / PULSE_SPEED) })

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

// The pivot: each Hub slides off the middle of its outer ring, away from where
// its Nodes crowd (see lib/pivot.ts).
const PIVOT: PivotTuning = {
  // The Hub weighs as much as this many Nodes, so a few Nodes barely move it.
  hubWeight: 4,
  // At most this share of the farthest Node's distance. More bunches the
  // badges on the side it slides toward.
  maxShift: 0.35,
  // It moves once where it should be is 0.4 Hub radii from where it is.
  deadZone: 0.4,
}

// The fan: each Lane's slice of the circle sized by how busy it is, so a
// crowded Lane widens and quiet ones close up (see lib/fan.ts).
const FAN: FanTuning = {
  // Half even, half by use.
  strength: 0.6,
  // A quiet Lane keeps at least this many degrees (40 in the even fan).
  minWidth: 22,
  // A Lane twice as busy gets about 1.7 times the room.
  power: 0.75,
  // Widths change once one is 3 degrees off.
  deadZone: 3,
}

// Whatever moves (a Hub on its pivot, a Node as its row reflows or its Lane
// turns, the view as the drawing grows) slides there inside the drawing, at
// the browser's own frame rate, never by redrawing (see lib/tween.ts).
const MOTION: MotionTuning = {
  durMs: 450,
  // Under a unit (about a pixel) is not worth sliding.
  minMove: 0.5,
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
  // A new rest drawing (see `settle`) stays covered this long: time to load
  // and play out its slides unseen, before the layers over it are let go.
  restCoverMs: 900,
  // About how long a new drawing takes to reach the screen after it is
  // built; its slides are timed for then. Pulses do not depend on it: each
  // batch is drawn once in a layer of its own and starts when that loads.
  frameLoadMs: 140,
  // Each new drawing fades in over the one under it for this long.
  fadeInMs: 150,
  // Pulses asked for are batched: a new Pulse layer at most this often, all
  // that started since in it. Longer means fewer layers, later Pulses.
  pulseBatchMs: 250,
  // Most Pulse layers over the drawing at once (each gone once its Pulses
  // land). While at it, new Pulses wait for one to go.
  pulseLayers: 16,
  // The view only grows while things arrive, so the plate never zooms in and
  // out frame by frame; once it has not had to grow for this long, it closes
  // in on the drawing again (one smooth zoom). Never, for now: the plate holds
  // its size until /session-viz reset rather than zooming in after a quiet spell.
  viewRelaxMs: Number.POSITIVE_INFINITY,
  // Room added around the view whenever it is made or has to grow, as a share
  // of its size, so the small wobbles (a Hub sliding, a name near the edge)
  // fall inside it and only a real change in size zooms the drawing.
  viewPad: 0,
}

// ---- State ------------------------------------------------------------------

const PANE = 'session-visualizer'
const TITLE = 'Viz'

// Bump a tag when the code's idea of the value changes: a value stored under
// another tag (by an older version, which outlives a reload) reads as initial.
const modelAtom = atom(
  { plugin: 'session-visualizer', key: 'model' } as const,
  createModel(),
  { shape: 'model-4' },
)
const pulsesAtom = atom(
  { plugin: 'session-visualizer', key: 'pulses' } as const,
  createPulses(),
  { shape: 'pulses-1' },
)
const emptyFrame = (): Frame => ({ rest: null, layers: [], pulses: [], banner: null, log: [], hookWorst: [], hookEvents: [] })
const frameAtom = atom(
  { plugin: 'session-visualizer', key: 'frame' } as const,
  emptyFrame(),
  { shape: 'frame-8' },
)
// The timed hook runs (see lib/hooktiming.ts).
const hooksAtom = atom(
  { plugin: 'session-visualizer', key: 'hooks' } as const,
  createBook() as SavedBook,
  { shape: 'hooks-1' },
)
// The models that answered and the session's tokens (see lib/modeluse.ts).
const modelsAtom = atom(
  { plugin: 'session-visualizer', key: 'models' } as const,
  createModelBook() as SavedModels,
  { shape: 'models-1' },
)
// What the permission checks decided, per tool (see lib/permissions.ts).
const permsAtom = atom(
  { plugin: 'session-visualizer', key: 'perms' } as const,
  createPermBook() as SavedPerms,
  { shape: 'perms-1' },
)

type Host = Parameters<Hook<'session.start'>>[0]
type Timer = ReturnType<Host['clock']['after']>

// What happened, as the handler applies it: a demo step without its time.
type Applied =
  | Omit<Extract<Step, { kind: 'start' }>, 'at'>
  | Omit<Extract<Step, { kind: 'end' }>, 'at'>
  | Omit<Extract<Step, { kind: 'spawn' }>, 'at'>
  | Omit<Extract<Step, { kind: 'endHub' }>, 'at'>
  | Omit<Extract<Step, { kind: 'hook' }>, 'at'>
  | Omit<Extract<Step, { kind: 'usage' }>, 'at'>
  | Omit<Extract<Step, { kind: 'verdict' }>, 'at'>

// The working copy. `$.state` holds the saved copy, written by `flush`, which
// is what a reload of this module starts from.
let model: Model = createModel()
let pulses: PulseState = createPulses()

let isOpen = false
// The subagents each call spawned, by that call's id, until it returns: one
// for an Agent call, several for a Workflow call (its agents share its id).
const spawnedBy = new Map<string, Set<string>>()
// The budget that froze the drawing, said in words; null while drawing.
let frozen: string | null = null
let lastFrame: Frame = emptyFrame()
// Every hook event's timed runs, and what the settings configure for each.
let book: HookBook = createBook()
let modelBook: ModelBook = createModelBook()
let permBook: PermBook = createPermBook()
let limits: Limits = {}
let hookSeq = 0
let stepSeq = 0
let permSeq = 0
// When the rest drawing was last replaced (see `settle`).
let restSince = -Infinity

// A Node waits for its outbound Pulse: it is not seen lit (or, new, at all)
// before the Pulse reaches it. By Hub id and Node key: when the Pulse
// arrives, on the clock (Infinity while it waits to leave); which of those
// Nodes were new to the drawing; and the Nodes the last drawing held.
const nodeKey = (hub: string, key: string): string => `${hub}\u0000${key}`
let arrivals = new Map<string, number>()
let waitingNew = new Set<string>()
let drawnNodes = new Set<string>()
function awaitPulse(key: string, arrives: number): void {
  arrivals.set(key, arrives)
  if (!drawnNodes.has(key)) waitingNew.add(key)
}
let settleTimer: Timer | null = null
// Wakes a flush when the oldest Pulse layer is over, to take it away.
let pulseTimer: Timer | null = null
// The pane's width in columns when it was last drawn, for `/session-viz stats`. A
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
// Where each Hub has slid to, and each Hub's Lane widths, by Hub id; and the
// slides the last frame drew. Module variables: after a reload everything
// starts where it should be, with no slide.
let pivots = new Map<string, Point>()
let fans = new Map<string, number[]>()
let tweens = new Map<string, Tween>()
// Whether the two Hooks lists (the slowest runs, the events) show under the
// call table. Off by default: the call table is always shown. A module
// variable, so a reload starts hidden again. Hooks are still timed either way.
let showHookLists = false
// Each Hub's outer ring is a fixed size (its minimum), and what is inside is
// scaled to fit it: Nodes come nearer the Hub and shrink as more arrive, and
// the ring, so the plate, never changes size.
function fitRings(drawnHubs: ReturnType<typeof layout>['hubs']): ReturnType<typeof layout>['hubs'] {
  return drawnHubs.map(hub => {
    const fixed = hub.r * VIEW.ringMin
    const need = ringRadius(hub)
    const fitted = need > fixed ? scaleAbout(hub, fixed / need, ringCentre(hub)) : hub

    return { ...fitted, ringHold: fixed }
  })
}
// The view box held around the drawing, and when it last had to grow.
let held: { bounds: Bounds; grewAt: number } | null = null

const sameBounds = (a: Bounds, b: Bounds): boolean =>
  a.minX === b.minX && a.minY === b.minY && a.maxX === b.maxX && a.maxY === b.maxY

// The view for this frame: the held box, grown to take in the drawing, or
// closed in on it once it has not grown for `viewRelaxMs`.
const padded = (box: Bounds, share: number): Bounds => {
  const x = (box.maxX - box.minX) * share
  const y = (box.maxY - box.minY) * share

  return { minX: box.minX - x, minY: box.minY - y, maxX: box.maxX + x, maxY: box.maxY + y }
}

function holdView(tight: Bounds, at: number): Bounds {
  if (held === null) {
    held = { bounds: padded(tight, TIMING.viewPad), grewAt: at }
  } else {
    const grown = unionBounds(held.bounds, tight)
    if (!sameBounds(grown, held.bounds)) held = { bounds: padded(grown, TIMING.viewPad), grewAt: at }
    else if (at - held.grewAt >= TIMING.viewRelaxMs && !sameBounds(tight, held.bounds)) held = { bounds: tight, grewAt: at }
  }

  return held.bounds
}

// Each Hub's pivot, held until the pull is worth moving for; Hubs gone are forgotten.
function steer(drawnHubs: ReturnType<typeof layout>['hubs']): Map<string, Point> {
  const next = new Map<string, Point>()
  for (const hub of drawnHubs) next.set(hub.id, holdPivot(pivots.get(hub.id), pivotTarget(hub, PIVOT), hub.r, PIVOT))
  pivots = next

  return next
}

// Each Hub's Lane widths, held the same way.
function spread(viewHubs: ReturnType<typeof snapshot>['hubs']): Map<string, number[]> {
  const next = new Map<string, number[]>()
  for (const hub of viewHubs) next.set(hub.id, holdFan(fans.get(hub.id), fanTarget(hub.lanes, FAN), FAN))
  fans = next

  return next
}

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

// One timed run of a hook event goes in the book, and its Node's hover with it.
function noteHook(run: HookRun): void {
  book = noteRun(book, run)
  model = setHover(model, 'Hooks', run.event, hoverFor(run.event, book, limits))
}

// A tool's Node is tinted by the worst verdict it has seen: amber once a call
// was asked about, red once one was denied; one only allowed keeps its colour.
function permHeat(): Record<string, number> {
  const heat: Record<string, number> = {}
  for (const [key, stats] of Object.entries(permBook.tools)) {
    const tint = tintOf(stats)
    if (tint === 'deny') heat[key] = 1
    else if (tint === 'ask') heat[key] = 0.55
  }

  return heat
}

// How near each event's last run came to its limit, by event.
function hookHeat(): Record<string, number> {
  const heat: Record<string, number> = {}
  for (const [event, stats] of Object.entries(book.events)) {
    const share = heatOf(stats.lastMs, stats.lastLimitMs)
    if (share !== null) heat[event] = share
  }

  return heat
}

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
            // Every call rides the one Hub, whichever agent made it.
            hub: MAIN,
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
        model = spawnAgent(model, change.hub, change.parent === MAIN ? null : change.parent, change.type, at)
        break
      case 'endHub':
        model = endAgent(model, change.hub, at)
        break
      case 'hook':
        noteHook({ ...change.run, id: `hook-${++hookSeq}`, at })
        break
      case 'verdict': {
        const key = permKey(change.tool)
        permBook = notePermission(permBook, { tool: change.tool, at, decision: change.decision, reason: change.reason, rule: change.rule })
        model = setHover(model, 'Permissions', key, hoverForTool(key, permBook))
        break
      }
      case 'usage': {
        const used = { input: change.input, output: change.output, cacheRead: change.cacheRead, cacheWrite: change.cacheWrite, model: change.model }
        modelBook = noteStep(modelBook, { at, requested: change.model, ms: change.ms, usage: used })
        model = setTokens(model, change.id, change.input, change.output)
        model = setHover(model, 'Model', change.model, hoverForModel(change.model, modelBook))
        break
      }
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
    // The drawing's slides are timed for when it reaches the screen.
    const shownAt = at + TIMING.frameLoadMs
    // Pulse layers whose Pulses have all landed are taken away.
    let pulseLayers = lastFrame.pulses.filter(layer => layer.until > at)
    // Waiting Pulses start only when a new layer may go out; until then they
    // wait, and a flush is asked for when it may.
    const lastLayerAt = lastFrame.pulses[lastFrame.pulses.length - 1]?.id ?? -Infinity
    const batchWait = lastLayerAt + TIMING.pulseBatchMs - at
    const mayLaunch = batchWait <= 0 && pulseLayers.length < TIMING.pulseLayers
    const played = mayLaunch ? play(pulses, at) : { state: pulses, frame: [], started: [] }
    pulses = played.state
    if (!mayLaunch && pulses.waiting.length > 0 && batchWait > 0) {
      $.clock.after(Math.ceil(batchWait), () => schedule($))
    }
    // What is on screen now: the newest layer, or the rest drawing once they
    // have all been let go.
    const top = lastFrame.layers[lastFrame.layers.length - 1] ?? lastFrame.rest ?? undefined
    let svg = plainSvg(top)
    // The table under the drawing: kept as it was while the drawing is frozen.
    let log = lastFrame.log
    let hookWorst = lastFrame.hookWorst
    let hookEvents = lastFrame.hookEvents
    let aspect = top?.aspect ?? 1
    // Nothing is drawn until there is something to draw: an empty drawing
    // has a tiny view, and the first real one would zoom out from it, the Hub
    // filling the pane for a moment.
    if (frozen === null && model.hubs.length > 0) {
      const view = snapshot(model, at, hookHeat(), permHeat())
      log = view.log
      hookWorst = showHookLists ? worstRows(book) : []
      hookEvents = showHookLists ? eventRows(book) : []
      const laid = layout(view, spread(view.hubs))
      const pivoted = applyPivot(laid, steer(laid.hubs))
      const drawnLayout = { ...pivoted, hubs: fitRings(pivoted.hubs) }
      const hold = holdView(viewBounds(drawnLayout), at)
      // The Pulses that started now, in one new layer, drawn once. Each
      // outbound one's Node waits for it (see `reveals` below).
      if (played.started.length > 0) {
        const layer = buildPulseSvg(drawnLayout, played.started, COLORS, { fill: DRAWING.fill, hold })
        if (layer.ok && pulseLayers.length < TIMING.pulseLayers) {
          pulseLayers = [...pulseLayers, { id: at, svg: layer.svg, aspect: layer.aspect, until: at + (layer.until ?? 0) }]
          for (const pulse of played.started) {
            if (pulse.direction === 'out') awaitPulse(nodeKey(pulse.hub, pulse.key), at + TIMING.frameLoadMs + pulse.begin + pulse.dur)
          }
        } else {
          pulses = { ...pulses, dropped: pulses.dropped + played.started.length }
          for (const pulse of played.started) arrivals.delete(nodeKey(pulse.hub, pulse.key))
        }
      }
      // An outbound Pulse still waiting to leave: its Node waits too.
      for (const pulse of pulses.waiting) {
        const key = nodeKey(pulse.hub, pulse.key)
        if (pulse.direction === 'out' && !arrivals.has(key)) awaitPulse(key, Infinity)
      }
      const reveals = new Map<string, Reveal>()
      for (const [key, arrives] of arrivals) {
        if (arrives <= shownAt) {
          arrivals.delete(key)
          waitingNew.delete(key)
        } else {
          reveals.set(key, { at: arrives - shownAt, isNew: waitingNew.has(key) })
        }
      }

      const totalsText = totalsLine(modelBook)
      const tokens = totalsText === null ? undefined : { text: totalsText, hover: hoverForTotals(modelBook) }
      const motion = createMotion(tweens, shownAt, MOTION)
      // The drawing holds no Pulses: they are in layers of their own (above),
      // so redrawing it never touches one in flight.
      let built = buildSvg(drawnLayout, [], COLORS, {
        fill: DRAWING.fill,
        motion,
        fadeInMs: TIMING.fadeInMs,
        reveals,
        agents: view.agents,
        hold,
        tokens,
      })
      // The slides cost room in the SVG: past the limit, the frame is drawn
      // without them, and the next starts from where things are.
      tweens = motion.tweens
      if (!built.ok) {
        tweens = new Map()
        built = buildSvg(drawnLayout, [], COLORS, { fill: DRAWING.fill, fadeInMs: TIMING.fadeInMs, reveals, agents: view.agents, hold, tokens })
      }
      drawnNodes = new Set(
        drawnLayout.hubs.flatMap(hub => hub.lanes.flatMap(lane => lane.nodes.map(node => nodeKey(hub.id, node.key)))),
      )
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
      frozen === null ? null : `Frozen: ${frozen}. Collection goes on; /session-viz resumes drawing.`
    // An unchanged drawing is not sent again, so an idle pane costs nothing.
    const pulsesChanged =
      pulseLayers.length !== lastFrame.pulses.length ||
      pulseLayers.some((layer, i) => layer.id !== lastFrame.pulses[i]?.id)
    const logChanged =
      JSON.stringify([log, hookWorst, hookEvents]) !==
      JSON.stringify([lastFrame.log, lastFrame.hookWorst, lastFrame.hookEvents])
    if (svg !== plainSvg(top) || banner !== lastFrame.banner || pulsesChanged || logChanged) {
      const isNewDrawing = svg !== plainSvg(top) && svg !== ''
      const newest = { id: at, svg, aspect }
      const layers = isNewDrawing ? [...lastFrame.layers, newest].slice(-TIMING.layers) : lastFrame.layers
      // The rest drawing holds the room, so when the drawing changes size (a
      // subagent opens or goes) it is replaced at once by a copy of the
      // newest, which loads under that newest one and is never seen loading.
      let rest = lastFrame.rest
      if (isNewDrawing && (rest === null || Math.abs(rest.aspect - aspect) > 1e-6)) {
        rest = restOf(newest)
        restSince = at
      }
      lastFrame = { rest, layers, pulses: pulseLayers, banner, log, hookWorst, hookEvents }
      noteRedraw(meter, at)
      await update($, frameAtom, () => lastFrame)
      if (isNewDrawing) settle($)
    }
    // Take the oldest Pulse layer away once its Pulses have landed.
    pulseTimer?.cancel()
    pulseTimer = null
    const nextGone = Math.min(...pulseLayers.map(layer => layer.until))
    if (Number.isFinite(nextGone)) {
      pulseTimer = $.clock.after(Math.max(0, Math.ceil(nextGone - at)), () => {
        pulseTimer = null
        schedule($)
      })
    }
  }

  lastSaveAt = at
  await update($, modelAtom, () => model)
  await update($, pulsesAtom, () => pulses)
  await update($, hooksAtom, () => book)
  await update($, modelsAtom, () => modelBook)
  await update($, permsAtom, () => permBook)
}

// The rest drawing as a copy of `layer`, with the same id (so it is known as
// that layer's copy) but text of its own: the desktop seems to show only one
// of two SVGs with the very same text, so a copy that matched the layer over
// it froze the drawing. `plainSvg` undoes the mark, to compare drawings.
const REST_MARK = '<desc>rest</desc>'
const restOf = (layer: Layer): Layer => ({ ...layer, svg: layer.svg.replace(/<\/svg>$/, `${REST_MARK}</svg>`) })
const plainSvg = (layer: Layer | undefined): string => (layer === undefined ? '' : layer.svg.replace(REST_MARK, ''))

// Once the drawing has rested, the rest drawing becomes a copy of the newest
// layer (loading under it, unseen), and once that copy has had time to load
// and play out its slides, every layer over it is let go. No drawing ever
// moves into or out of the flow: the desktop would reload it, and blink.
function settle($: Host, after = TIMING.settleMs): void {
  settleTimer?.cancel()
  settleTimer = $.clock.after(after, () => {
    settleTimer = null
    const top = lastFrame.layers[lastFrame.layers.length - 1]
    if (top === undefined) return
    const at = now()
    if (lastFrame.rest?.id !== top.id) {
      lastFrame = { ...lastFrame, rest: restOf(top) }
      restSince = at
      update($, frameAtom, () => lastFrame).catch(noteError)
      settle($, TIMING.restCoverMs)
      return
    }
    const left = restSince + TIMING.restCoverMs - at
    if (left > 0) {
      settle($, Math.ceil(left))
      return
    }
    lastFrame = { ...lastFrame, layers: [] }
    update($, frameAtom, () => lastFrame).catch(noteError)
  })
}

// ---- The table under the drawing ----------------------------------------------

// The columns of the call table: what each shows, and its width in cells (the
// name takes what is left).
const COLUMNS = { time: 9, lane: 12, agent: 16, tokens: 6, took: 8, result: 8 }

// The call table's columns for a pane `columns` wide: the Call column takes
// what the others leave (a flexible one would let a long name push its
// neighbours out of line). As the pane narrows, Call shrinks first, down to
// `CALL_MIN`; then the Agent column shrinks, down to `AGENT_MIN`, before it
// goes; then Time goes. `agent` is the Agent column's width, 0 when it is gone.
const CALL_MIN = 12
const AGENT_MIN = 6
function callColumns(columns: number): { time: boolean; agent: number; call: number } {
  const base = columns - 1 - COLUMNS.lane - 2 * COLUMNS.tokens - COLUMNS.took - COLUMNS.result
  const withTime = base - COLUMNS.time
  const time = withTime >= CALL_MIN
  const rest = time ? withTime : base
  const wanted = time ? Math.min(COLUMNS.agent, rest - CALL_MIN) : 0
  const agent = wanted >= AGENT_MIN ? wanted : 0

  return { time, agent, call: Math.max(6, rest - agent) }
}

// A text cut to `chars` characters, with an ellipsis where it was cut.
const cut = (text: string, chars: number): string =>
  text.length <= chars ? text : `${text.slice(0, Math.max(1, chars - 1))}…`

const two = (value: number): string => String(value).padStart(2, '0')
// A call's start as the clock on the wall reads it.
const clockTime = (at: number): string => {
  const date = new Date(at)
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}
const took = (ms: number | null): string =>
  ms === null ? '…' : ms < 1_000 ? `${Math.round(ms)} ms` : `${(ms / 1_000).toFixed(1)} s`

// The pane is left to the app's own background. Each drawing paints a backdrop
// of its own (see `buildSvg`), which is what hides the drawings stacked under it.
const openPane = ($: Host) =>
  $.ui.open({ id: PANE, title: TITLE, backgroundColor: 'transparent' })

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
  arrivals = new Map()
  waitingNew = new Set()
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
  '/session-viz                  open or close the Viz (or resume a frozen one)',
  `/session-viz demo [${DEMOS}]  play made-up Activities (burst when none is named)`,
  '/session-viz hooks [on|off]   show or hide the Hooks lists under the calls (hidden at first)',
  '/session-viz stats [reset]    the self-meter, or start it again',
  '/session-viz reset            clear the Viz back to an empty pane',
].join('\n')

const ms = (value: number): string => `${value.toFixed(2)} ms`
const count = (value: number): string => value.toLocaleString('en-US')

// The self-meter's lines for model use and permission checks. A saved record
// that cannot be read says so instead of failing the whole report.
function usageLines(): string[] {
  try {
    const requests = Object.values(modelBook.models).reduce((n, one) => n + one.requests, 0)
    const total = Object.values(permBook.tools).reduce(
      (sum, one) => ({ allows: sum.allows + one.allows, asks: sum.asks + one.asks, denies: sum.denies + one.denies }),
      { allows: 0, asks: 0, denies: 0 },
    )

    return [
      `model requests: ${requests}`,
      `tokens: in ${modelBook.totals.input}, out ${modelBook.totals.output}, cache read ${modelBook.totals.cacheRead}`,
      `permission checks: ${total.allows + total.asks + total.denies} (${total.allows} allowed, ${total.asks} asked, ${total.denies} denied)`,
    ]
  } catch {
    return ['model requests and permission checks: unreadable']
  }
}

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
    ...usageLines(),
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

// Back to an empty pane: every Node, subagent label, table row and Pulse so
// far is let go, and a running demo stops. Activity is collected again at
// once; the pane stays open or closed as it was, and the self-meter keeps
// counting (`/session-viz stats reset` starts that again).
async function reset($: Host): Promise<string> {
  demo?.timer.cancel()
  demo = null
  for (const timer of [settleTimer, pulseTimer]) timer?.cancel()
  settleTimer = null
  pulseTimer = null
  model = createModel()
  pulses = createPulses()
  arrivals = new Map()
  waitingNew = new Set()
  drawnNodes = new Set()
  pivots = new Map()
  fans = new Map()
  tweens = new Map()
  held = null
  frozen = null
  restSince = -Infinity
  lastFrame = emptyFrame()
  book = createBook()
  modelBook = createModelBook()
  permBook = createPermBook()
  drawn = { chars: 0, nodes: 0, merged: 0, hubs: 0, playing: 0 }
  await update($, modelAtom, () => model)
  await update($, pulsesAtom, () => pulses)
  await update($, frameAtom, () => lastFrame)
  await update($, hooksAtom, () => book)
  await update($, modelsAtom, () => modelBook)
  await update($, permsAtom, () => permBook)
  if (isOpen) schedule($)

  return 'The Viz is reset: an empty pane, and Activity is collected again from now.'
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

  if (word === 'reset') return reset($)

  if (word === 'hooks') {
    if (arg !== '' && arg !== 'on' && arg !== 'off') return USAGE
    showHookLists = arg === '' ? !showHookLists : arg === 'on'
    // Redraw now, so the lists come or go without waiting for the next Activity.
    if (isOpen) schedule($)

    return showHookLists
      ? 'The Hooks lists (slowest runs, events) are shown under the calls.'
      : 'The Hooks lists are hidden. /session-viz hooks shows them again.'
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
        name: 'session-viz',
        description: 'Open or close the Viz, play a demo, or show its self-meter',
        argumentHint: '[demo [burst|rate|flood|nodes] | hooks [on|off] | stats [reset] | reset]',
      })
    } catch (error) {
      noteError(error)
    }
    try {
      meter = createMeter(await sync($))
      // A session starts with no Agent call outstanding: none left over can leak.
      spawnedBy.clear()
      // A reload starts from what was saved.
      model = await read($, modelAtom)
      pulses = await read($, pulsesAtom)
      lastFrame = await read($, frameAtom)
      book = await read($, hooksAtom)
      modelBook = await read($, modelsAtom)
      permBook = await read($, permsAtom)
      if (await isShown($)) opened($)
    } catch (error) {
      noteError(error)
    }
    // What the settings configure for each hook event: its candidates and its
    // shortest timeout. Read once per session; a failed read leaves no limits.
    try {
      limits = limitsFrom(await $.settings.read({ key: 'hooks' }))
    } catch {
      // Limits are optional: without them nothing is judged timed out.
      limits = {}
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
      // A call that spawned subagents has returned: they are done (unless a
      // call of their own is still running, which keeps a label lit).
      const spawned = spawnedBy.get(e.tool_use_id)
      if (spawned !== undefined) {
        spawnedBy.delete(e.tool_use_id)
        for (const agent of spawned) ingest($, { kind: 'endHub', hub: agent }, now())
      }
    } catch (error) {
      noteError(error)
    }

    return ran
  }).catch(($, e, next) => next(e))
  // Should the hook itself fail, `next(e)` runs the call, or replays what it
  // already settled to: the session never sees the Viz's failure.

  // Passive: times the classic events (the settings hooks' own) as the chain
  // runs beneath this module, and hands the result back untouched. A run is
  // recorded after the fact, so a hook of ours can never delay or alter it.
  on('classic.*', async ($, e, next) => {
    const event = String((next as { event?: unknown }).event ?? 'unknown').replace(/^classic\./, '')
    const id = `hook-${++hookSeq}`
    const startedAt = now()
    const began = performance.now()
    try {
      ingest($, { kind: 'start', activity: { id, agentId: null, lane: 'Hooks', key: event, label: event, hover: event } }, startedAt)
    } catch (error) {
      noteError(error)
    }
    // The engine's result, handed back as it came: typed `never` so it fits
    // whichever event this is, and read here only through `unknown`.
    const ran = await (next as unknown as (e: unknown) => Promise<never>)(e)
    try {
      const ms = performance.now() - began
      const limitMs = limits[event]?.limitMs ?? null
      const outcome = outcomeOf(ran, ms, limitMs)
      noteHook({ id, at: startedAt, event, forWhat: forWhat(e), ms, limitMs, outcome })
      ingest($, { kind: 'end', id, result: outcome === 'ok' ? 'ok' : 'error' }, now())
    } catch (error) {
      noteError(error)
    }

    return ran
  }).catch(($, e, next) => (next as unknown as (e: unknown) => Promise<never>)(e))

  // Passive: a model request goes on exactly as it came, every chunk and the
  // whole response handed back untouched. `yield*` passes the stream through,
  // so this hook never holds a chunk. What the request cost is recorded once it
  // is over, and a failure of ours is counted, never thrown.
  on('turn.step', async function* ($, e, next) {
    const id = `step-${++stepSeq}`
    const requested = e.model
    const startedAt = now()
    const began = performance.now()
    try {
      ingest($, { kind: 'start', activity: { id, agentId: e.agentId ?? null, lane: 'Model', key: requested, label: requested, hover: requested } }, startedAt)
    } catch (error) {
      noteError(error)
    }
    let response: Awaited<ReturnType<typeof next>['result']> | undefined
    try {
      response = yield* next(e)

      return response
    } finally {
      try {
        const used = usageFrom(response?.usage)
        modelBook = noteStep(modelBook, { at: startedAt, requested, ms: performance.now() - began, effort: e.effort, usage: used })
        if (used !== null) model = setTokens(model, id, used.input, used.output)
        model = setHover(model, 'Model', requested, hoverForModel(used?.model ?? requested, modelBook))
        const failed = response === undefined || response.stopReason === null || response.stopReason === 'refusal'
        ingest($, { kind: 'end', id, result: failed ? 'error' : 'ok' }, now())
      } catch (error) {
        noteError(error)
      }
    }
  }).catch(async function* ($, e, next) {
    return yield* next(e)
  })

  // Passive: the engine's verdict on a call (allow, ask or deny) is read after
  // the fact and handed back as it came. Every check is counted, the ones the
  // mode allows by itself too, so the lane shows how busy the checks are.
  on('tool.check', async ($, e, next) => {
    const ran = await next(e)
    try {
      const verdict = verdictFrom(ran)
      if (verdict !== null) {
        const key = permKey(e.tool)
        const at = now()
        const id = `perm-${++permSeq}`
        permBook = notePermission(permBook, { tool: e.tool, at, ...verdict })
        ingest($, { kind: 'start', activity: { id, agentId: e.agentId ?? null, lane: 'Permissions', key, label: key, hover: key } }, at)
        model = setHover(model, 'Permissions', key, hoverForTool(key, permBook))
        ingest($, { kind: 'end', id, result: verdict.decision === 'deny' ? 'error' : 'ok' }, now())
      }
    } catch (error) {
      noteError(error)
    }

    return ran
  }).catch(($, e, next) => next(e))

  // A subagent starts: its label (named by its type) appears under the Agents
  // badge. Passive, as above: the spawn goes on and comes back as it was.
  on('agent.spawn', async ($, e, next) => {
    const ran = await next(e)
    try {
      if (ran.deny === undefined && ran.agentId !== undefined) {
        ingest($, { kind: 'spawn', hub: ran.agentId, parent: e.parentAgentId ?? MAIN, type: e.subagentType }, now())
        // When the Agent call that spawned it returns, it is done (see
        // `tool.call`). A background one's call returns at once; its next
        // call of its own lights its label again.
        if (e.tool_use_id !== '') spawnedBy.set(e.tool_use_id, (spawnedBy.get(e.tool_use_id) ?? new Set()).add(ran.agentId))
      }
    } catch (error) {
      noteError(error)
    }

    return ran
  }).catch(($, e, next) => next(e))

  // The person's close mark closes the pane; the Viz stops drawing until /session-viz.
  on('ui.close', ($, e, next) => {
    if (e.id === PANE) closed()

    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'session-viz' }, async ($, e) => {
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
    const table = callColumns(e.props.bodyColumns)
    const runs = runColumns(e.props.bodyColumns)
    const events = eventColumns(e.props.bodyColumns)

    return (
      <Box flexDirection="column">
        {frame.banner !== null && <Text bold>{frame.banner}</Text>}
        {frame.rest === null ? (
          <Text dimColor>No Activity yet. Try /session-viz demo.</Text>
        ) : (
          // Each drawing is keyed by when it was made, so one the surface
          // already shows keeps its frame from one draw to the next.
          // The rest drawing is in the flow: it holds the room (always the
          // newest drawing's size) and takes the pointer, for hover names and
          // tooltips. The newer layers are laid over it, then the Pulse layers
          // over those, all in this one group (the desktop places a Box with
          // an absolute child as `position: relative`). Nothing else spans the
          // drawing: the desktop sets no `pointer-events: none`, so an empty
          // Box laid over it would take every hover.
          <Box>
            <Box key={`rest-${frame.rest.id}`}>
              <Svg
                source={frame.rest.svg}
                width={width}
                height={Math.max(60, Math.round(width * frame.rest.aspect))}
                alt="The Viz: the session's Activity, drawn as Pulses along Strands"
                isInteractive
              />
            </Box>
            {frame.layers.map(layer => (
              <Box
                key={`frame-${layer.id}`}
                position="absolute"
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
            {/* Each batch of Pulses in a transparent layer of its own, after
                the drawings so it is painted over them, drawn once and never
                redrawn. */}
            {frame.pulses.map(layer => (
              <Box key={`pulse-${layer.id}`} position="absolute" top={0} left={0}>
                <Svg
                  source={layer.svg}
                  width={width}
                  height={Math.max(60, Math.round(width * layer.aspect))}
                  alt="Pulses"
                  isInteractive
                />
              </Box>
            ))}
          </Box>
        )}
        {/* The latest calls, newest first: what each was, which agent made
            it, how long it took and how it went. A subagent is told here, by
            name, while its calls ride the Hub's own Lanes above. */}
        {frame.log.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Box flexDirection="row">
              {table.time && <Box width={COLUMNS.time}><Text dimColor bold>Time</Text></Box>}
              <Box width={COLUMNS.lane}><Text dimColor bold>Lane</Text></Box>
              <Box width={table.call}><Text dimColor bold>Call</Text></Box>
              {table.agent > 0 && <Box width={table.agent}><Text dimColor bold>{cut('Agent', table.agent - 1)}</Text></Box>}
              <Box width={COLUMNS.tokens}><Text dimColor bold>In</Text></Box>
              <Box width={COLUMNS.tokens}><Text dimColor bold>Out</Text></Box>
              <Box width={COLUMNS.took}><Text dimColor bold>Took</Text></Box>
              <Box width={COLUMNS.result}><Text dimColor bold>Result</Text></Box>
            </Box>
            {frame.log.map(row => (
              <Box key={`call-${row.id}`} flexDirection="row">
                {table.time && <Box width={COLUMNS.time}><Text dimColor>{clockTime(row.at)}</Text></Box>}
                <Box width={COLUMNS.lane}><Text>{row.lane}</Text></Box>
                <Box width={table.call}><Text wrap="truncate-end">{cut(row.label, table.call - 1)}</Text></Box>
                {table.agent > 0 && (
                  <Box width={table.agent}><Text wrap="truncate-end" dimColor={row.agent === null}>{cut(row.agent ?? 'main', table.agent - 1)}</Text></Box>
                )}
                <Box width={COLUMNS.tokens}><Text dimColor>{tokenText(row.tokensIn)}</Text></Box>
                <Box width={COLUMNS.tokens}><Text dimColor>{tokenText(row.tokensOut)}</Text></Box>
                <Box width={COLUMNS.took}>
                  <Text color={row.durationMs === null ? undefined : tookColor(row.durationMs)} dimColor={row.durationMs === null}>
                    {took(row.durationMs)}
                  </Text>
                </Box>
                <Box width={COLUMNS.result}>
                  <Text
                    color={row.result === 'error' ? ERROR_COLOR : row.result === 'ok' ? OK_COLOR : undefined}
                    dimColor={row.result === null}
                  >
                    {row.result ?? 'running'}
                  </Text>
                </Box>
              </Box>
            ))}
          </Box>
        )}
        {/* The five worst hook runs: timed-out ones pinned first, in red; Took
            on the call table's scale, against each run's own limit. */}
        {frame.hookWorst.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Slowest hook runs</Text>
            <Box flexDirection="row">
              {runs.time && <Box width={HOOK_COLUMNS.time}><Text dimColor bold>Time</Text></Box>}
              <Box width={runs.event}><Text dimColor bold>Event</Text></Box>
              {runs.forWhat > 0 && <Box width={runs.forWhat}><Text dimColor bold>{cut('For', runs.forWhat - 1)}</Text></Box>}
              <Box width={HOOK_COLUMNS.took}><Text dimColor bold>Took</Text></Box>
              {runs.limit && <Box width={HOOK_COLUMNS.limit}><Text dimColor bold>Limit</Text></Box>}
              <Box width={HOOK_COLUMNS.result}><Text dimColor bold>Result</Text></Box>
            </Box>
            {frame.hookWorst.map(run => (
              <Box key={`hook-run-${run.id}`} flexDirection="row">
                {runs.time && <Box width={HOOK_COLUMNS.time}><Text dimColor>{clockTime(run.at)}</Text></Box>}
                <Box width={runs.event}>
                  <Text wrap="truncate-end" color={run.outcome === 'timeout' ? ERROR_COLOR : undefined}>{cut(run.event, runs.event - 1)}</Text>
                </Box>
                {runs.forWhat > 0 && (
                  <Box width={runs.forWhat}><Text wrap="truncate-end" dimColor>{cut(run.forWhat, runs.forWhat - 1)}</Text></Box>
                )}
                <Box width={HOOK_COLUMNS.took}>
                  <Text wrap="truncate-end" color={run.limitMs === null ? undefined : heatColor(run.ms / run.limitMs)}>{cut(took(run.ms), HOOK_COLUMNS.took - 1)}</Text>
                </Box>
                {runs.limit && (
                  <Box width={HOOK_COLUMNS.limit}>
                    <Text wrap="truncate-end" dimColor>{cut(run.limitMs === null ? 'none' : took(run.limitMs), HOOK_COLUMNS.limit - 1)}</Text>
                  </Box>
                )}
                <Box width={HOOK_COLUMNS.result}>
                  <Text color={run.outcome === 'ok' ? OK_COLOR : ERROR_COLOR}>
                    {run.outcome === 'timeout' ? 'timed out' : run.outcome}
                  </Text>
                </Box>
              </Box>
            ))}
          </Box>
        )}
        {/* One row per hook event. */}
        {frame.hookEvents.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Hook events</Text>
            <Box flexDirection="row">
              <Box width={events.event}><Text dimColor bold>Event</Text></Box>
              <Box width={EVENT_COLUMNS.runs}><Text dimColor bold>Runs</Text></Box>
              {events.slowest && <Box width={EVENT_COLUMNS.slowest}><Text dimColor bold>Slowest</Text></Box>}
              {events.average && <Box width={EVENT_COLUMNS.average}><Text dimColor bold>Average</Text></Box>}
              <Box width={EVENT_COLUMNS.timeouts}><Text dimColor bold>Timeouts</Text></Box>
            </Box>
            {frame.hookEvents.map(row => (
              <Box key={`hook-event-${row.event}`} flexDirection="row">
                <Box width={events.event}><Text wrap="truncate-end">{cut(row.event, events.event - 1)}</Text></Box>
                <Box width={EVENT_COLUMNS.runs}><Text wrap="truncate-end">{cut(String(row.runs), EVENT_COLUMNS.runs - 1)}</Text></Box>
                {events.slowest && (
                  <Box width={EVENT_COLUMNS.slowest}><Text wrap="truncate-end">{cut(took(row.slowestMs), EVENT_COLUMNS.slowest - 1)}</Text></Box>
                )}
                {events.average && (
                  <Box width={EVENT_COLUMNS.average}><Text wrap="truncate-end">{cut(took(row.averageMs), EVENT_COLUMNS.average - 1)}</Text></Box>
                )}
                <Box width={EVENT_COLUMNS.timeouts}>
                  <Text wrap="truncate-end" color={row.timeouts > 0 ? ERROR_COLOR : undefined} dimColor={row.timeouts === 0}>
                    {cut(String(row.timeouts), EVENT_COLUMNS.timeouts - 1)}
                  </Text>
                </Box>
              </Box>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}

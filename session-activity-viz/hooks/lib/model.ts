import type { Activity } from './activity'
import type { Lane } from './types'

// Every Lane, in the fixed order the Viz draws them. A snapshot always lists
// all nine, so the layout never has to guess which are present.
export const LANES: readonly Lane[] = [
  'Model',
  'Files',
  'Shell',
  'Web',
  // Agents points down, toward the subagents drawn below the Hub.
  'Agents',
  'MCP',
  'Hooks',
  'Skills',
  'Permissions',
]

// Starting values, tuned at the prototype review.
export const DEFAULTS = {
  // How long an idle Node takes to fade from full brightness to the floor.
  decayMs: 60_000,
  // The dimmest a Node gets: an idle Node never disappears.
  floorBrightness: 0.15,
  // Touches after which a Node is as hot as it gets.
  heatTouches: 10,
  // Most Nodes kept at once; past it the longest-idle ones merge into "+N more".
  maxNodes: 300,
  // How long a finished subagent's Hub takes to fade out before it is dropped.
  hubFadeMs: 8_000,
  // An Activity still running after this long is presumed lost (a missed
  // finish) and stops glowing, with no verdict recorded.
  staleMs: 600_000,
}

// The model is plain data, so it can be kept in `$.state` and survive a reload.
export type Result = 'ok' | 'error'

type NodeData = {
  key: string
  label: string
  hover: string
  count: number
  running: number
  lastTouched: number
  lastResult: Result | null
  lastDurationMs: number | null
}

type HubData = {
  id: string
  parent: string | null
  nodes: Partial<Record<Lane, NodeData[]>>
  // How many Nodes on each Lane were merged away to stay under the cap.
  merged: Partial<Record<Lane, number>>
  // When a subagent finished; null while it is active. The main Hub never ends.
  endedAt: number | null
}

// Where a started Activity lives and when it began, until it finishes.
type InFlight = { hub: string; lane: Lane; key: string; startedAt: number }

export type Model = {
  hubs: HubData[]
  inFlight: Record<string, InFlight>
  maxNodes: number
}

export type NodeView = {
  key: string
  label: string
  hover: string
  count: number
  isRunning: boolean
  lastResult: Result | null
  lastDurationMs: number | null
  // 1 while running, then fading to DEFAULTS.floorBrightness as it sits idle.
  brightness: number
}

export type LaneView = { lane: Lane; nodes: NodeView[]; merged: number }
export type HubView = {
  id: string
  parent: string | null
  // 1 while active, fading to 0 after the subagent ends (then it is dropped).
  opacity: number
  lanes: LaneView[]
}
export type Snapshot = { hubs: HubView[] }

export function createModel(options: { maxNodes?: number } = {}): Model {
  return { hubs: [], inFlight: {}, maxNodes: options.maxNodes ?? DEFAULTS.maxNodes }
}

// A subagent has been spawned by `parent`. If its Hub already appeared because
// one of its calls came first, the parent is corrected to the real one.
export function spawnHub(
  model: Model,
  id: string,
  parent: string,
  _now: number,
): Model {
  if (model.hubs.some(hub => hub.id === id)) {
    return {
      ...model,
      hubs: model.hubs.map(hub => (hub.id === id ? { ...hub, parent } : hub)),
    }
  }

  return {
    ...model,
    hubs: [...model.hubs, { id, parent, nodes: {}, merged: {}, endedAt: null }],
  }
}

// A subagent has finished: its Hub starts to fade. The main Hub, an unknown
// Hub and one already ended are left alone.
export function endHub(model: Model, id: string, now: number): Model {
  const target = model.hubs.find(hub => hub.id === id)
  if (target === undefined || id === 'main' || target.endedAt !== null) return model

  return {
    ...model,
    hubs: model.hubs.map(hub => (hub.id === id ? { ...hub, endedAt: now } : hub)),
  }
}

// An Activity has started: its Node appears (or is touched again) on its Lane.
export function record(model: Model, activity: Activity, now: number): Model {
  const hubId = activity.agentId ?? 'main'
  const existing = model.hubs.find(one => one.id === hubId)
  // A subagent seen for the first time hangs off the main Hub until told more.
  const hub = existing ?? {
    id: hubId,
    parent: hubId === 'main' ? null : 'main',
    nodes: {},
    merged: {},
    endedAt: null,
  }
  const lane = hub.nodes[activity.lane] ?? []
  const nodes = lane.some(node => node.key === activity.key)
    ? lane.map(node =>
        node.key === activity.key
          ? {
              ...node,
              count: node.count + 1,
              running: node.running + 1,
              lastTouched: now,
            }
          : node,
      )
    : [
        ...lane,
        {
          key: activity.key,
          label: activity.label,
          hover: activity.hover,
          count: 1,
          running: 1,
          lastTouched: now,
          lastResult: null,
          lastDurationMs: null,
        },
      ]
  const updated = { ...hub, nodes: { ...hub.nodes, [activity.lane]: nodes } }

  return trim({
    ...model,
    // A Hub keeps its place, so the drawing never shuffles.
    hubs: existing
      ? model.hubs.map(one => (one.id === hubId ? updated : one))
      : [...model.hubs, updated],
    inFlight: {
      ...model.inFlight,
      [activity.id]: { hub: hubId, lane: activity.lane, key: activity.key, startedAt: now },
    },
  })
}

function countNodes(model: Model): number {
  return model.hubs.reduce(
    (total, hub) =>
      total + LANES.reduce((sum, lane) => sum + (hub.nodes[lane]?.length ?? 0), 0),
    0,
  )
}

// The idle Node that has gone longest untouched, or null if all are running.
function oldestIdle(model: Model): { hub: string; lane: Lane; key: string } | null {
  let oldest: { hub: string; lane: Lane; key: string; at: number } | null = null
  for (const hub of model.hubs) {
    for (const lane of LANES) {
      for (const node of hub.nodes[lane] ?? []) {
        if (node.running === 0 && (oldest === null || node.lastTouched < oldest.at)) {
          oldest = { hub: hub.id, lane, key: node.key, at: node.lastTouched }
        }
      }
    }
  }

  return oldest
}

// Keep the Node count at or under the cap by merging the longest-idle Nodes
// into their Lane's "+N more" count. Running Nodes are never merged, so when
// only running ones are left the cap is soft.
function trim(model: Model): Model {
  let current = model
  while (countNodes(current) > current.maxNodes) {
    const gone = oldestIdle(current)
    if (gone === null) break

    current = {
      ...current,
      hubs: current.hubs.map(hub =>
        hub.id !== gone.hub
          ? hub
          : {
              ...hub,
              nodes: {
                ...hub.nodes,
                [gone.lane]: (hub.nodes[gone.lane] ?? []).filter(
                  node => node.key !== gone.key,
                ),
              },
              merged: { ...hub.merged, [gone.lane]: (hub.merged[gone.lane] ?? 0) + 1 },
            },
      ),
    }
  }

  return current
}

// An Activity has ended. One that is not running (never started, or already
// finished) changes nothing.
export function finish(
  model: Model,
  id: string,
  result: Result,
  now: number,
): Model {
  const started = model.inFlight[id]
  if (started === undefined) return model

  const { [id]: _done, ...inFlight } = model.inFlight
  const hubs = model.hubs.map(hub =>
    hub.id !== started.hub
      ? hub
      : {
          ...hub,
          nodes: {
            ...hub.nodes,
            [started.lane]: (hub.nodes[started.lane] ?? []).map(node =>
              node.key !== started.key
                ? node
                : {
                    ...node,
                    running: Math.max(0, node.running - 1),
                    lastTouched: now,
                    lastResult: result,
                    lastDurationMs: now - started.startedAt,
                  },
            ),
          },
        },
  )

  return { ...model, hubs, inFlight }
}

// Called now and then: any Activity running longer than `DEFAULTS.staleMs` is
// presumed lost. Its Node stops running; no result or duration is recorded.
export function sweep(model: Model, now: number): Model {
  const stale = Object.entries(model.inFlight).filter(
    ([, started]) => now - started.startedAt >= DEFAULTS.staleMs,
  )
  if (stale.length === 0) return model

  const inFlight = { ...model.inFlight }
  let hubs = model.hubs
  for (const [id, started] of stale) {
    delete inFlight[id]
    hubs = hubs.map(hub =>
      hub.id !== started.hub
        ? hub
        : {
            ...hub,
            nodes: {
              ...hub.nodes,
              [started.lane]: (hub.nodes[started.lane] ?? []).map(node =>
                node.key !== started.key
                  ? node
                  : { ...node, running: Math.max(0, node.running - 1) },
              ),
            },
          },
    )
  }

  return { ...model, hubs, inFlight }
}

function brightnessOf(node: NodeData, now: number): number {
  if (node.running > 0) return 1

  const { decayMs, floorBrightness, heatTouches } = DEFAULTS
  const fresh = Math.max(0, 1 - (now - node.lastTouched) / decayMs)
  // A Node touched often glows brighter, up to `heatTouches` touches.
  const heat = Math.min(node.count, heatTouches) / heatTouches

  return floorBrightness + (1 - floorBrightness) * fresh * (0.4 + 0.6 * heat)
}

export function snapshot(model: Model, now: number): Snapshot {
  const opacityOf = (hub: HubData): number =>
    hub.endedAt === null
      ? 1
      : Math.max(0, 1 - (now - hub.endedAt) / DEFAULTS.hubFadeMs)

  return {
    hubs: model.hubs.filter(hub => opacityOf(hub) > 0).map(hub => ({
      id: hub.id,
      parent: hub.parent,
      opacity: opacityOf(hub),
      lanes: LANES.map(lane => ({
        lane,
        merged: hub.merged[lane] ?? 0,
        nodes: (hub.nodes[lane] ?? []).map(node => ({
          key: node.key,
          label: node.label,
          hover: node.hover,
          count: node.count,
          isRunning: node.running > 0,
          lastResult: node.lastResult,
          lastDurationMs: node.lastDurationMs,
          brightness: brightnessOf(node, now),
        })),
      })),
    })),
  }
}

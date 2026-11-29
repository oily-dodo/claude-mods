import type { Activity } from './activity'
import type { Lane } from './types'

// Every Lane, in the fixed order the Viz draws them. A snapshot always lists
// all nine, so the layout never has to guess which are present.
export const LANES: readonly Lane[] = [
  'Model',
  'Files',
  'Shell',
  'Web',
  // Agents points down, toward the subagents' labels drawn below it.
  'Agents',
  'MCP',
  'Hooks',
  'Skills',
  'Permissions',
]

// Every call is drawn on the one Hub, whichever agent made it; the agent is
// kept for its label and for the table.
export const MAIN = 'main'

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
  // How long a finished or dormant subagent's label takes to fade out before
  // it is dropped.
  agentFadeMs: 8_000,
  // A subagent with nothing running and no call for this long is dormant: its
  // label stops glowing and starts to fade.
  agentDormantMs: 5_000,
  // Calls kept for the table under the drawing, newest first.
  logRows: 10,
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
  // Kept for the saved shape; the one Hub never ends.
  endedAt: number | null
}

// A subagent: what it was spawned as, who spawned it, and how busy it is.
type AgentData = {
  id: string
  parent: string | null
  // Its type (`Explore`, `general-purpose`, ...), or null until it is known.
  type: string | null
  startedAt: number
  // When it finished; null while it may still work.
  endedAt: number | null
  // Its last call's start or finish.
  lastActive: number
  running: number
}

// One call, for the table: what, by whom, how long, how it went.
type LogData = {
  id: string
  at: number
  lane: Lane
  label: string
  // The subagent that made it; null for the main session.
  agent: string | null
  // Its name as last known, kept on the row: the subagent itself is dropped
  // once its label fades, while its rows may still be in the table.
  agentName: string | null
  durationMs: number | null
  result: Result | null
  // The tokens a model request spent (uncached input, output), for the In and
  // Out columns; null on a row with none, which is every row but a Model's.
  tokensIn: number | null
  tokensOut: number | null
}

// Where a started Activity lives and when it began, until it finishes.
type InFlight = { hub: string; lane: Lane; key: string; startedAt: number; agent: string | null }

export type Model = {
  hubs: HubData[]
  inFlight: Record<string, InFlight>
  maxNodes: number
  agents: AgentData[]
  log: LogData[]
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
  // A Hooks Node: how near its event's last run came to its limit. A Permissions
  // Node: 0.55 once a call was asked about, 1 once one was denied. 0 to 1.
  heat?: number | null
}

export type LaneView = { lane: Lane; nodes: NodeView[]; merged: number }
export type HubView = {
  id: string
  parent: string | null
  // 1 while active, fading to 0 after the subagent ends (then it is dropped).
  opacity: number
  lanes: LaneView[]
}
// A subagent's label: its name, whether it glows, and how faded it is.
export type AgentView = { id: string; label: string; isActive: boolean; opacity: number }
// A row of the table. `agent` is the subagent's name, or null for the main
// session; a call still running has no duration or result yet.
export type LogView = {
  id: string
  at: number
  lane: Lane
  label: string
  agent: string | null
  durationMs: number | null
  result: Result | null
  tokensIn: number | null
  tokensOut: number | null
}
export type Snapshot = { hubs: HubView[]; agents: AgentView[]; log: LogView[] }

export function createModel(options: { maxNodes?: number } = {}): Model {
  return { hubs: [], inFlight: {}, maxNodes: options.maxNodes ?? DEFAULTS.maxNodes, agents: [], log: [] }
}

// A subagent has been spawned by `parent` (null: the main session) as `type`.
// If its calls came first, what was guessed about it is corrected.
export function spawnAgent(
  model: Model,
  id: string,
  parent: string | null,
  type: string | null,
  now: number,
): Model {
  if (model.agents.some(agent => agent.id === id)) {
    return {
      ...model,
      agents: model.agents.map(agent =>
        agent.id === id ? { ...agent, parent, type: type ?? agent.type, endedAt: null, lastActive: now } : agent,
      ),
      // Its rows made before its name was known take it now.
      log: type === null ? model.log : model.log.map(entry => (entry.agent === id ? { ...entry, agentName: nameOf(type, id) } : entry)),
    }
  }

  return {
    ...model,
    agents: [...model.agents, { id, parent, type, startedAt: now, endedAt: null, lastActive: now, running: 0 }],
  }
}

// A subagent has finished: its label starts to fade. An unknown one, or one
// already ended, is left alone.
export function endAgent(model: Model, id: string, now: number): Model {
  const target = model.agents.find(agent => agent.id === id)
  if (target === undefined || target.endedAt !== null) return model

  return {
    ...model,
    agents: model.agents.map(agent => (agent.id === id ? { ...agent, endedAt: now } : agent)),
  }
}

// One more (or one fewer) call running in a subagent, seen at `now`.
function touchAgent(agents: AgentData[], id: string | null, delta: number, now: number): AgentData[] {
  if (id === null) return agents
  const known = agents.some(agent => agent.id === id)
  // A late finish for one already dropped brings no label back.
  if (!known && delta <= 0) return agents
  const list = known
    ? agents
    : // A subagent seen for the first time hangs off the main session until told more.
      [...agents, { id, parent: null, type: null, startedAt: now, endedAt: null, lastActive: now, running: 0 }]

  return list.map(agent =>
    agent.id === id
      ? {
          ...agent,
          running: Math.max(0, agent.running + delta),
          lastActive: now,
          // A call from one thought done shows it is still at work.
          endedAt: delta > 0 ? null : agent.endedAt,
        }
      : agent,
  )
}

// An Activity has started: its Node appears (or is touched again) on its Lane
// of the one Hub, and it heads the table.
export function record(model: Model, activity: Activity, now: number): Model {
  const existing = model.hubs.find(one => one.id === MAIN)
  const hub = existing ?? { id: MAIN, parent: null, nodes: {}, merged: {}, endedAt: null }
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
  const entry: LogData = {
    id: activity.id,
    at: now,
    lane: activity.lane,
    label: activity.label,
    agent: activity.agentId,
    agentName:
      activity.agentId === null
        ? null
        : nameOf(model.agents.find(agent => agent.id === activity.agentId)?.type ?? null, activity.agentId),
    durationMs: null,
    result: null,
    tokensIn: null,
    tokensOut: null,
  }

  return trim({
    ...model,
    // A Hub keeps its place, so the drawing never shuffles.
    hubs: existing ? model.hubs.map(one => (one.id === MAIN ? updated : one)) : [...model.hubs, updated],
    inFlight: {
      ...model.inFlight,
      [activity.id]: { hub: MAIN, lane: activity.lane, key: activity.key, startedAt: now, agent: activity.agentId },
    },
    agents: touchAgent(model.agents, activity.agentId, 1, now),
    // A hook's run is not a call: it has the Hooks lists, so it does not crowd
    // the table (every tool call raises at least one). Nor is a permission
    // verdict, one of which comes with every call.
    log:
      activity.lane === 'Hooks' || activity.lane === 'Permissions'
        ? model.log
        : [entry, ...model.log.filter(one => one.id !== activity.id)].slice(0, DEFAULTS.logRows),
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
  const durationMs = now - started.startedAt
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
                    lastDurationMs: durationMs,
                  },
            ),
          },
        },
  )

  return {
    ...model,
    hubs,
    inFlight,
    agents: touchAgent(model.agents, started.agent ?? null, -1, now),
    log: model.log.map(entry => (entry.id === id ? { ...entry, durationMs, result } : entry)),
  }
}

// How bright a subagent's label is at `now`: 1 while active, then fading out
// once it ended, or once it has been quiet for `agentDormantMs`.
function agentLight(agent: AgentData, now: number): { isActive: boolean; opacity: number } {
  // A call running in it keeps it lit even once its Agent call has returned
  // (a background subagent's returns at once).
  const isActive = agent.running > 0 || (agent.endedAt === null && now - agent.lastActive < DEFAULTS.agentDormantMs)
  if (isActive) return { isActive, opacity: 1 }
  const fadingSince = agent.endedAt ?? agent.lastActive + DEFAULTS.agentDormantMs
  return { isActive, opacity: Math.max(0, 1 - (now - fadingSince) / DEFAULTS.agentFadeMs) }
}

// Called now and then: any Activity running longer than `DEFAULTS.staleMs` is
// presumed lost. Its Node stops running; no result or duration is recorded.
// Subagents whose labels have faded out are dropped.
export function sweep(model: Model, now: number): Model {
  const agents = model.agents.filter(agent => agent.running > 0 || agentLight(agent, now).opacity > 0)
  const stale = Object.entries(model.inFlight).filter(
    ([, started]) => now - started.startedAt >= DEFAULTS.staleMs,
  )
  if (stale.length === 0) return agents.length === model.agents.length ? model : { ...model, agents }

  const inFlight = { ...model.inFlight }
  let hubs = model.hubs
  let swept = agents
  for (const [id, started] of stale) {
    delete inFlight[id]
    swept = touchAgent(swept, started.agent ?? null, -1, now)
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

  return { ...model, hubs, inFlight, agents: swept }
}

function brightnessOf(node: NodeData, now: number): number {
  if (node.running > 0) return 1

  const { decayMs, floorBrightness, heatTouches } = DEFAULTS
  const fresh = Math.max(0, 1 - (now - node.lastTouched) / decayMs)
  // A Node touched often glows brighter, up to `heatTouches` touches.
  const heat = Math.min(node.count, heatTouches) / heatTouches

  return floorBrightness + (1 - floorBrightness) * fresh * (0.4 + 0.6 * heat)
}

// A subagent's name: its type, or a short form of its id until that is known,
// cut to `NAME_CHARS` so one long name cannot push its label out of its row.
const NAME_CHARS = 24
function nameOf(type: string | null, id: string): string {
  const name = type ?? (id.length > 10 ? `${id.slice(0, 8)}…` : id)
  return Array.from(name).length > NAME_CHARS ? `${Array.from(name).slice(0, NAME_CHARS - 1).join('')}…` : name
}

// `hookHeat` is the closeness to its limit of each hook event's last run, by
// event name; it tints the Nodes of the Hooks Lane.
export function snapshot(
  model: Model,
  now: number,
  hookHeat: Readonly<Record<string, number>> = {},
  permHeat: Readonly<Record<string, number>> = {},
): Snapshot {
  return {
    hubs: model.hubs.map(hub => ({
      id: hub.id,
      parent: hub.parent,
      opacity: 1,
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
          ...(lane === 'Hooks' && hookHeat[node.key] !== undefined ? { heat: hookHeat[node.key] } : {}),
          ...(lane === 'Permissions' && permHeat[node.key] !== undefined ? { heat: permHeat[node.key] } : {}),
        })),
      })),
    })),
    agents: model.agents
      .map(agent => ({ id: agent.id, label: nameOf(agent.type, agent.id), ...agentLight(agent, now) }))
      .filter(agent => agent.opacity > 0),
    log: model.log.map(({ agentName, ...entry }) => ({ ...entry, agent: agentName })),
  }
}

// Puts a model request's tokens on its row of the table, once the response is
// in. A row that is not there (never recorded, or pushed out) is left alone.
export function setTokens(model: Model, id: string, tokensIn: number, tokensOut: number): Model {
  if (!model.log.some(entry => entry.id === id)) return model

  return { ...model, log: model.log.map(entry => (entry.id === id ? { ...entry, tokensIn, tokensOut } : entry)) }
}

// Sets what a Node says on hover, once it exists (the Hooks Lane's change with
// every run). A Node that is not there is left alone.
export function setHover(model: Model, lane: Lane, key: string, hover: string): Model {
  return {
    ...model,
    hubs: model.hubs.map(hub => {
      const nodes = hub.nodes[lane]
      if (nodes === undefined || !nodes.some(node => node.key === key)) return hub

      return { ...hub, nodes: { ...hub.nodes, [lane]: nodes.map(node => (node.key === key ? { ...node, hover } : node)) } }
    }),
  }
}

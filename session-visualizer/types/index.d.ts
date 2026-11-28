// The values this mod keeps in `$.state`, written out in full: a contract must
// stand alone. They are the same shapes as `Model` in hooks/lib/model.ts and
// `PulseState` in hooks/lib/pulses.ts. register.tsx assigns each way between
// them, so `tsc -p` fails if the two drift apart.

export type Lane =
  | 'Model'
  | 'Files'
  | 'Shell'
  | 'Web'
  | 'Hooks'
  | 'MCP'
  | 'Agents'
  | 'Skills'
  | 'Permissions'

export type Result = 'ok' | 'error'

export type SavedNode = {
  key: string
  label: string
  hover: string
  count: number
  running: number
  lastTouched: number
  lastResult: Result | null
  lastDurationMs: number | null
}

export type SavedHub = {
  id: string
  parent: string | null
  nodes: Partial<Record<Lane, SavedNode[]>>
  merged: Partial<Record<Lane, number>>
  endedAt: number | null
}

// A subagent: its type once known, who spawned it, and how busy it is.
export type SavedAgent = {
  id: string
  parent: string | null
  type: string | null
  startedAt: number
  endedAt: number | null
  lastActive: number
  running: number
}

// One call for the table under the drawing; `agent` is the subagent's id.
export type SavedCall = {
  id: string
  at: number
  lane: Lane
  label: string
  agent: string | null
  // The subagent's name as last known, kept on the row.
  agentName: string | null
  durationMs: number | null
  result: Result | null
  // A model request's tokens (uncached input, output); null on any other row.
  tokensIn: number | null
  tokensOut: number | null
}

// What the Model Lane keeps, per model that answered, and the session's token
// total (see hooks/lib/modeluse.ts).
export type SavedModelStats = {
  requests: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalMs: number
  slowestMs: number
  lastMs: number
  lastAt: number
  lastEffort: string | null
}
export type SavedTotals = { input: number; output: number; cacheRead: number; cacheWrite: number }
export type ModelBook = { models: Record<string, SavedModelStats>; totals: SavedTotals }

// What the Permissions Lane keeps, per tool (an MCP tool is its server); see
// hooks/lib/permissions.ts.
export type PermDecision = 'allow' | 'ask' | 'deny'
export type SavedPermStats = {
  allows: number
  asks: number
  denies: number
  lastVerdict: PermDecision
  lastAt: number
  lastReason: string | null
  lastRule: string | null
}
export type PermBook = { tools: Record<string, SavedPermStats> }

// One timed run of a hook event, for the Hooks lists (see hooks/lib/hooktiming.ts).
export type HookOutcome = 'ok' | 'blocked' | 'timeout'
export type SavedHookRun = {
  id: string
  at: number
  event: string
  forWhat: string
  ms: number
  limitMs: number | null
  outcome: HookOutcome
}
export type SavedEventStats = {
  runs: number
  slowestMs: number
  totalMs: number
  timeouts: number
  lastMs: number
  lastAt: number
  lastLimitMs: number | null
  lastOutcome: HookOutcome
}
export type HookBook = { events: Record<string, SavedEventStats>; worst: SavedHookRun[] }
// One row of the per-event list.
export type EventRow = { event: string; runs: number; slowestMs: number; averageMs: number; timeouts: number }

export type Model = {
  hubs: SavedHub[]
  inFlight: Record<string, { hub: string; lane: Lane; key: string; startedAt: number; agent: string | null }>
  maxNodes: number
  agents: SavedAgent[]
  log: SavedCall[]
}

// A row of the table as drawn: `agent` is the subagent's name, null for the
// main session.
export type CallRow = Omit<SavedCall, 'agentName'>

export type SavedPulse = {
  id: string
  hub: string
  lane: Lane
  key: string
  direction: 'out' | 'in'
  failed: boolean
}

export type PulseState = {
  waiting: SavedPulse[]
  playing: (SavedPulse & { startedAt: number })[]
  dropped: number
}

// One drawn SVG: `id` is when it was made (its key in the pane), `aspect` its
// height over its width.
export type Layer = { id: number; svg: string; aspect: number }

// What the pane draws: the latest SVGs, oldest first and stacked, newest on
// top, so a new one loads over the last instead of the pane going blank; and
// the banner shown while a budget is blown and the drawing is frozen.
//
// `pulses` are transparent layers over the drawing, each holding the Pulses
// that started at one draw. One is drawn once and never changed, so a new
// drawing beneath it cannot restart its Pulses; it goes at `until`, once they
// have landed.
export type PulseLayer = Layer & { until: number }
//
// `rest` is the drawing that holds the pane's room and takes the pointer
// (hover names, tooltips): in the flow, under every layer, and replaced (by a
// copy of the newest layer, while that layer still covers it) when the
// drawing changes size and once it rests. `layers` are laid over it.
// `log` is the table under the drawing: the latest calls, newest first.
// `hookWorst` and `hookEvents` are the two Hooks lists under the table.
export type Frame = {
  rest: Layer | null
  layers: Layer[]
  pulses: PulseLayer[]
  banner: string | null
  log: CallRow[]
  hookWorst: SavedHookRun[]
  hookEvents: EventRow[]
}

declare module 'claude-code' {
  interface PluginState {
    'session-visualizer': {
      model: Shaped<Model>
      pulses: Shaped<PulseState>
      frame: Shaped<Frame>
      hooks: Shaped<HookBook>
      models: Shaped<ModelBook>
      perms: Shaped<PermBook>
    }
  }
}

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

export type Model = {
  hubs: SavedHub[]
  inFlight: Record<string, { hub: string; lane: Lane; key: string; startedAt: number }>
  maxNodes: number
}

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
export type Frame = { layers: Layer[]; banner: string | null }

declare module 'claude-code' {
  interface PluginState {
    'session-activity-viz': {
      model: Shaped<Model>
      pulses: Shaped<PulseState>
      frame: Shaped<Frame>
    }
  }
}

// Colours for the call table under the drawing.
//
// The table is pane Text, not part of the SVG, so it cannot follow the app's
// light or dark mode the way the drawing does. Each colour here is picked to
// read on both pane backgrounds (#251a14 dark, #f6ead3 light) at about 3.8:1,
// the most two backgrounds this far apart allow for one colour.

// Green to red, quickest first.
export const TOOK_SCALE = [
  '#148931',
  '#278914',
  '#558413',
  '#7b7b12',
  '#9b6f16',
  '#c5551c',
  '#e13030',
] as const

export const OK_COLOR = TOOK_SCALE[0]
export const ERROR_COLOR = TOOK_SCALE[6]

// Up to `greenMs` a call is green; it reddens on a log scale from there and is
// fully red from `redMs`: 500 ms green, about 1.6 s amber, 5 s and over red.
export const TOOK_RANGE = { greenMs: 500, redMs: 5_000 }

export function tookColor(ms: number): string {
  const { greenMs, redMs } = TOOK_RANGE
  if (!(ms > greenMs)) return TOOK_SCALE[0]
  const t = Math.min(1, Math.log(ms / greenMs) / Math.log(redMs / greenMs))
  return TOOK_SCALE[Math.round(t * (TOOK_SCALE.length - 1))] ?? ERROR_COLOR
}

// A token count for the In and Out columns: `999`, `1.2k`, `84k`, `1.2M`; a
// dash where a row has no count (a tool call has no tokens of its own).
export function tokenText(count: number | null | undefined): string {
  if (count === null || count === undefined || !Number.isFinite(count) || count < 0) return '–'
  if (count < 1_000) return String(Math.round(count))
  const k = count / 1_000
  const thousands = k < 10 ? Number(k.toFixed(1)) : Math.round(k)
  if (thousands < 1_000) return `${thousands}k`
  const m = count / 1_000_000

  return `${m < 10 ? Number(m.toFixed(1)) : Math.round(m)}M`
}

// The same scale for a share of a limit used (0 to 1): a hook that used a tenth
// of its limit is green, one at its limit is red.
export function heatColor(heat: number): string {
  const t = Math.min(1, Math.max(0, heat))
  return TOOK_SCALE[Math.round(t * (TOOK_SCALE.length - 1))] ?? ERROR_COLOR
}

// ---- Widths of the three tables ------------------------------------------------
//
// A pane's tables shrink to fit it, down to a floor, and scroll sideways below
// it. Above the floor each table fills the pane exactly: the fixed columns keep
// their width and the flexible ones (Call and Agent; Event and For; Event) share
// what is left, shrinking toward their minimum as the pane narrows. At the floor
// every column is still shown at its minimum. In a pane narrower than the floor
// the table is laid out at the floor and its Box (`overflowX="scroll"`) scrolls
// it, so nothing is squeezed, wrapped or dropped. Flexible columns are given
// exact widths, never `flexGrow`, and every cell is cut to its width, so a long
// name cannot push the cells after it out of line.

// The fixed columns, and their widths in cells (a cell includes its gap). The
// call table has two token columns (In and Out) of `tokens` each.
export const CALL_COLUMNS = { time: 9, lane: 12, tokens: 5, took: 8, result: 8 }
export const HOOK_COLUMNS = { time: 9, took: 8, limit: 8, result: 10 }
export const EVENT_COLUMNS = { runs: 6, slowest: 9, average: 9, timeouts: 9 }

// The flexible columns: Call and Agent in the call table, Event and For in the
// "Slowest hook runs" list, Event in the "Hook events" list. Agent and For grow
// to their maximum before Call and Event do. An event name is up to 18
// characters (PostToolUseFailure), so Event never goes below 19.
export const CALL_MIN = 11
export const AGENT_MIN = 6
export const AGENT_MAX = 16
export const EVENT_MIN = 19
export const FOR_MIN = 6
export const FOR_MAX = 12

const total = (columns: Record<string, number>): number => Object.values(columns).reduce((sum, one) => sum + one, 0)

const CALL_FIXED = total(CALL_COLUMNS) + CALL_COLUMNS.tokens
const RUN_FIXED = total(HOOK_COLUMNS)
const EVENT_FIXED = total(EVENT_COLUMNS)

// The narrowest pane each table fits without scrolling: the fixed columns, the
// flexible ones at their minimum, and one cell of slack.
export const CALL_FLOOR = 1 + CALL_FIXED + CALL_MIN + AGENT_MIN
export const RUN_FLOOR = 1 + RUN_FIXED + EVENT_MIN + FOR_MIN
export const EVENT_FLOOR = 1 + EVENT_FIXED + EVENT_MIN

// The Call and Agent columns of the call table for a pane `columns` wide.
export function callLayout(columns: number): { call: number; agent: number } {
  const room = Math.max(columns, CALL_FLOOR) - 1 - CALL_FIXED
  const agent = Math.min(AGENT_MAX, room - CALL_MIN)

  return { call: room - agent, agent }
}

// The Event and For columns of the "Slowest hook runs" list.
export function runLayout(columns: number): { event: number; forWhat: number } {
  const room = Math.max(columns, RUN_FLOOR) - 1 - RUN_FIXED
  const forWhat = Math.min(FOR_MAX, room - EVENT_MIN)

  return { event: room - forWhat, forWhat }
}

// The Event column of the "Hook events" list.
export const eventNameWidth = (columns: number): number => Math.max(columns, EVENT_FLOOR) - 1 - EVENT_FIXED

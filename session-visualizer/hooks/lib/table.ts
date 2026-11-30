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
// Each table keeps every column at all times. One column (the name) takes the
// room the others leave, and never goes below a readable minimum; a pane too
// narrow for the whole row scrolls the table sideways instead (the table sits in
// a Box with `overflowX="scroll"`, so its rows are as wide as their cells and
// nothing is squeezed, wrapped or dropped). The name column is given an exact
// width, never a flexible one, and every cell is cut to its width, so a long name
// cannot push the cells after it out of line.

// The columns of the call table and of the two Hooks lists, and their widths in
// cells. The call table has two token columns (In and Out) of `tokens` each.
export const CALL_COLUMNS = { time: 9, lane: 12, agent: 16, tokens: 6, took: 8, result: 8 }
export const HOOK_COLUMNS = { time: 9, forWhat: 12, took: 9, limit: 8, result: 10 }
export const EVENT_COLUMNS = { runs: 7, slowest: 10, average: 10, timeouts: 10 }

// The narrowest the name column gets: the Call column, and the Event column of
// either Hooks list (PermissionRequest, the longest event name, is 17).
export const CALL_MIN = 24
export const EVENT_MIN = 18

const total = (columns: Record<string, number>): number => Object.values(columns).reduce((sum, one) => sum + one, 0)

// The width of the name column for a pane `columns` wide: what the other columns
// leave (and one cell of slack), not less than `min`.
const nameWidth = (columns: number, others: number, min: number): number => Math.max(min, columns - 1 - others)

// The Call column of the call table.
export const callWidth = (columns: number): number =>
  nameWidth(columns, total(CALL_COLUMNS) + CALL_COLUMNS.tokens, CALL_MIN)

// The Event column of the "Slowest hook runs" list, and of the "Hook events" list.
export const runEventWidth = (columns: number): number => nameWidth(columns, total(HOOK_COLUMNS), EVENT_MIN)
export const eventNameWidth = (columns: number): number => nameWidth(columns, total(EVENT_COLUMNS), EVENT_MIN)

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

// ---- Widths of the two Hooks lists ---------------------------------------------
//
// Like the call table, each list gives its Event column an exact width, never a
// flexible one: a flexible column lets a long name push its neighbours out of
// line, and a row that is cut short pulls the cells after it left. Every cell is
// also cut to its width, and as the pane narrows the lowest-value columns go.

// The columns of the "Slowest hook runs" list and the "Hook events" list, and
// their widths in cells. The Event column takes what is left.
export const HOOK_COLUMNS = { time: 9, forWhat: 12, took: 9, limit: 8, result: 10 }
export const EVENT_COLUMNS = { runs: 7, slowest: 10, average: 10, timeouts: 10 }
// The narrowest the Event column gets before another column goes, and the
// narrowest the For column gets before it goes.
export const EVENT_MIN = 12
export const FOR_MIN = 6
// The narrowest the Event column ever is, when every other column is gone.
const EVENT_FLOOR = 6

// The "Slowest hook runs" columns for a pane `columns` wide. As the pane
// narrows, Event shrinks first, down to `EVENT_MIN`; then For shrinks, down to
// `FOR_MIN`, before it goes; then Time goes; then Limit. `forWhat` is the For
// column's width, 0 when it is gone. Took and Result always stay.
export function runColumns(columns: number): { limit: boolean; time: boolean; forWhat: number; event: number } {
  const room = columns - 1 - HOOK_COLUMNS.took - HOOK_COLUMNS.result
  const limit = room - HOOK_COLUMNS.limit >= EVENT_MIN
  const afterLimit = room - (limit ? HOOK_COLUMNS.limit : 0)
  const time = afterLimit - HOOK_COLUMNS.time >= EVENT_MIN
  const afterTime = afterLimit - (time ? HOOK_COLUMNS.time : 0)
  // For is shown only while Time is, so a column never comes back as the pane
  // narrows (Time going frees room that would otherwise bring For back).
  const wanted = time ? Math.min(HOOK_COLUMNS.forWhat, afterTime - EVENT_MIN) : 0
  const forWhat = wanted >= FOR_MIN ? wanted : 0

  return { limit, time, forWhat, event: Math.max(EVENT_FLOOR, afterTime - forWhat) }
}

// The "Hook events" columns for a pane `columns` wide, the same way: Event takes
// what is left, down to `EVENT_MIN`; then Average goes, then Slowest. Runs and
// Timeouts always stay.
export function eventColumns(columns: number): { slowest: boolean; average: boolean; event: number } {
  const room = columns - 1 - EVENT_COLUMNS.runs - EVENT_COLUMNS.timeouts
  // Slowest is the column the list is sorted by, so it is kept before Average.
  const slowest = room - EVENT_COLUMNS.slowest >= EVENT_MIN
  const afterSlowest = room - (slowest ? EVENT_COLUMNS.slowest : 0)
  const average = afterSlowest - EVENT_COLUMNS.average >= EVENT_MIN
  const afterAverage = afterSlowest - (average ? EVENT_COLUMNS.average : 0)

  return { slowest, average, event: Math.max(EVENT_FLOOR, afterAverage) }
}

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

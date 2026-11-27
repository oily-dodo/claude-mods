# Phase 3 spike: what the /viz demo found

Date: 2026-11-27. Written for ADR 0002 (how the Viz is drawn), due in Phase 5.
The words are the glossary's: Viz, Hub, Lane, Strand, Node, Activity, Pulse.

## The open facts

| Fact | Result |
| --- | --- |
| 1a. The desktop pane swaps an SVG without flicker | **No.** Each new `source` is a fresh sandboxed frame, blank until it loads, so the whole drawing blinks. **Fixed** by stacking: the pane keeps up to 3 recent SVGs, oldest first, each opaque and in a keyed `Box`, newest on top, and drops the lower ones 600 ms after the last new one. Seen in the pane: no blink. |
| 1b. Pulses carry on across a redraw through negative `begin` | **Mostly.** Each frame's SMIL clock starts when its frame has loaded, not when it was built, so a Pulse can jump by that load time. Seen as an occasional stutter. Not fixed; see below. |
| 4. `<title>` tooltips and CSS `:hover` work in the interactive SVG | **Yes, both.** The tooltip shows the hover text (path, count, last time, result). `:hover` fades a Node's name in; it was hard to read in a crowded Lane, so names now have a halo of the floor's colour and turn bold, with the sphere outlined, under the pointer. |

## Other findings

- **Size.** The desktop ignores the size written inside the SVG. Without one the
  frame is 300 × 150 px; with `width="100%"` it is full width but 150 px tall.
  The `Svg` element must be given `width` and `height` in pixels. A pane says
  its width only in columns: 102 columns measured about 890 px (8.7 a column),
  and `DRAWING.pxPerColumn` is 8.6, just under, so the SVG never overflows.
- **Colour.** The desktop draws a colour slightly darker than it is given
  (`#1c1917` showed as `#1a1817`). The pane is `#231914`; the SVG is filled
  with `#251a14` to show as the same. A pane's `backgroundColor` did not reach
  the area around the drawing.
- **No better engine.** `Client` draws in character cells only (no `Svg`,
  canvas or WebGL); `Shader` runs on the GPU but only in the app's `Backdrop`,
  with at most 8 numbers in. SVG with SMIL is the only way to draw the Viz in
  a pane, and 2.5D (projected, not modelled) is as far as it goes.

## Measured

Under `claude plugin test` (mocked clock, the same each run):

| Scenario | Handler p95 | Peak redraws in 1 s | Largest SVG | Nodes | Pulses dropped |
| --- | --- | --- | --- | --- | --- |
| 20 Activities/s for 30 s | 0.02 ms | 10 | 13,519 | 13 | 0 |
| 500 in 2 s | 0.01 ms | 10 | 24,055 | 13 | 534 |
| 200 distinct Nodes | 0.03 ms | 10 | 54,256 | 200 | 0 |
| Pane closed, 200 tool calls | 0.01 ms | 0 | none | none | 0 |
| 10 minutes idle after the demo | 0.07 ms | 0 after settling | 10,571, unchanged | 14 | 0 |

(SVG sizes are for the final look below.)

In the desktop app, the burst demo with this session's own tool calls:
handler p95 0.06 ms, 7 redraws at most in a second, 6,873 characters, 24
Nodes, no Pulses dropped, no recording errors. The worst case the model
allows (300 Nodes with huge names, 120 Pulses) is held under 90% of the
128,000-character limit by a test.

A budget breach found and fixed: the 200-Node run first peaked at 11 redraws
in a second, because the flush timer ran on an estimated clock. A flush now
checks the real clock and waits if early.

## What the look became (review gate A)

A 2.5D web: a floor tilted toward the viewer with nearer things larger, a lit
floor disc inside an outer ring traced in the same perspective, the nine Lanes
as uniform badges on that ring, a spoke in each Lane's colour from the Hub to
its badge, three web rings crossing the spokes, and each Node a shaded sphere
in its Lane's colour, sized by use, floating over its shadow and tied by a fine
thread to its spoke and to its row. Names: at most 8 per Hub in view, placed
so none overlap; the rest on hover. The knobs are `VIEW` and `PALETTE` in
`hooks/lib/svg.ts`, and `DRAWING`, `GEOMETRY_OVERRIDES` and `BUDGET` in
`hooks/register.tsx`.

## Open

- **Stutter (1b).** Fewer swaps would help: send a new SVG when a Node or Hub
  appears, and let SMIL in the current document carry the rest. The cost is
  Pulse timing: a Pulse may then start later than the 100 ms the plan allows.
- **An idle open pane** rebuilds the SVG once a second and sends nothing if it
  is unchanged. It could skip the rebuild while nothing is fading.
- **The lower half of the pane** is empty: the plan's slowest and timed-out
  hooks list belongs there (Phase 4, with the hook timing).
- **The rename** to Session Strands was to be decided at this gate.

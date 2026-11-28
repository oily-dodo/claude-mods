# Phase 3 spike: what the /session-viz demo found

Date: 2026-11-27, updated 2026-11-28 (see "Second session" below, which
supersedes the first where they differ). Written for ADR 0002 (how the Viz is
drawn), due in Phase 5. The words are the glossary's: Viz, Hub, Lane, Strand,
Node, Activity, Pulse.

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

## Second session (2026-11-28): the desktop pane made to work

The user saw every item below working in the desktop app (`/session-viz reset`, then
`/session-viz demo`). 116 tests pass, the types check, and validation passes.

### How the desktop really draws a pane

Read from the app's own renderer (`ion-dist.asar`, `assets/v1`; plain DOM,
not React) and confirmed by replaying the mod's real trees through that code.
Several facts in the first handoff were wrong; these replace them.

- **A Box's own `position: 'relative'` is ignored.** A Box is made
  `position: relative` only when it has a direct absolute Box child.
- **No `pointer-events: none` is ever set.** Whatever is painted on top
  takes the pointer, even an empty transparent Box. The "pointer goes to the
  parent" reading of the docs was wrong.
- **Each update builds a fresh DOM and morphs the old one into it.** An
  iframe (an interactive `Svg`) survives only if an old one has the same tag
  path and is `isEqualNode`, matched greedily in document order. A Box `key`
  plays no part in DOM identity.
- **The pane scroller has `contain: paint`**, and its max height is the
  body's rows times the line height.
- **An interactive `Svg` is a sandboxed `srcdoc` iframe**, sanitized by
  DOMPurify, with `color-scheme: light dark`. Inside it,
  `prefers-color-scheme` follows the **app's** mode, not the OS's, so CSS
  custom properties under `@media (prefers-color-scheme: light)` switch the
  drawing with the app.
- **A pane's `backgroundColor`** accepts only `"transparent"`.
- **Pane `Text`** (outside the SVG) cannot follow the mode: the mod is never
  told it. Its colours must read on both backgrounds.

### Fixed

| Problem | Cause | Fix |
| --- | --- | --- |
| Hover names and tooltips dead | An empty full-size `pulses` Box sat on top of the drawing and took the pointer (no `pointer-events: none` exists). | Each Pulse layer is its own absolute Box sized to its SVG, directly in the drawing group; nothing spans the drawing once it rests. A test checks every absolute Box holds an `Svg`. |
| Subagent Hubs missing | Live drawings only ever had one Hub: subagents never reached the model in a real session (the replay drew 3 Hubs fine). | Replaced by a design the user chose: every call pulses on the main Hub; each subagent is a **label** on a strand from the Agents badge, just outside the ring, glowing while it works and fading once done or dormant (`agentDormantMs` 5 s, `agentFadeMs` 8 s). Spawns come from `agent.spawn`; a subagent ends when its spawning Agent or Workflow call returns. |
| No record of what the Pulses were | (new) | A **call table** under the drawing: the last 10 calls (Time, Lane, Call, Agent, Took, Result). Result is green for ok, red for error; Took is green to 500 ms, then reddens on a log scale to red at 5 s (`hooks/lib/table.ts`). |
| Light mode looked wrong | One dark palette. | `LIGHT_PALETTE` (cream `#f6ead3`, the pane's own light colour), switched inside the SVG by CSS custom properties. Every colour is a class or `var()`, since element `style` attributes are taken by motion. The user prefers it to dark. |
| Pulses all one colour | Lost in a refactor. | Blue going out, green back on success, red back on an error or block. |
| New Node's shadow and tether showed before the sphere | Only the sphere waited for its Pulse. | Shadow and tether pieces wait with it (`opacity="0"` then the reveal animation); a link between two Nodes waits for the later one. |
| The plate shook during the first draw | The view box was refitted tightly every frame, so it zoomed in and out (about 10% over 0.5 s) as the outline changed; an empty first frame with a tiny box made a "giant Hub" flash. | The view box only grows while things arrive and closes in once after `viewRelaxMs` (8 s) without growth; nothing is drawn before the first Activity. |
| No way to start over | (new) | `/session-viz reset`: an empty pane, timers and the demo stopped, Activity collected again from then. |

### Engine facts found

- `agent.spawn` exists: input `subagentType`, `parentAgentId`,
  `tool_use_id`; result `agentId`.
- `agent.report` is in the docs but the installed CLI refuses it ("is not an
  event"), so a module hooking it fails to load.
- `$.clock.now()` is epoch milliseconds.
- Saved shapes were bumped to `model-3` and `frame-6`.

### Tools

- **Replay harness:** the desktop renderer's own functions, sliced from the
  installed app, run in a browser page over the Pane trees a
  `claude plugin test` run prints. It shows layout, stacking and hover
  exactly as the app does. It lived in the session scratchpad and is tied to
  this app build's minified names, so it is not committed; the next session
  rebuilds it only if needed.
- **Video tools** (`video-tools/`): frame-by-frame analysis of screen
  recordings found the plate shake (sizes per frame) when stills could not.

## Open

- **Cross-fade double images:** each new drawing cross-fades over the last
  for 150 ms. Much fainter now that frames no longer change size; shorten or
  drop the fade if it still shows.
- **The Hub's sideways pivot slide** may read as motion at the start.
- **Stutter (1b)** and **the idle rebuild** (next list) are unchanged.
- **The measured table above** predates this session and was not rerun.

## Open from the first session

- **Stutter (1b).** Fewer swaps would help: send a new SVG when a Node or Hub
  appears, and let SMIL in the current document carry the rest. The cost is
  Pulse timing: a Pulse may then start later than the 100 ms the plan allows.
- **An idle open pane** rebuilds the SVG once a second and sends nothing if it
  is unchanged. It could skip the rebuild while nothing is fading.
- **The lower half of the pane** now holds the call table; the plan's
  slowest and timed-out hooks list still belongs there (Phase 4).
- **The rename** to Session Strands was to be decided at this gate.

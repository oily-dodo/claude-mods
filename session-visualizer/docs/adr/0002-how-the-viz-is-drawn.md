# ADR-0002: The Viz is drawn as projected SVG in layers, inside a fixed ring

Status: Accepted
Owner: Oily Dodo Enterprises LLC
Date: 2026-11-29
Links: [glossary](../glossary/GLOSSARY.md),
[ADR-0001](0001-observe-only-and-fail-open.md),
[Phase 3 findings](../spike/phase-3-findings.md)

## Context

The Viz has to look like a live 3D web, change several times a second, keep
Pulses moving smoothly and never slow the session (ADR-0001). It can only draw
inside a mod pane, and the desktop app's pane is stricter than its docs say.
The Phase 3 spike measured what it does:

- `Client` draws in character cells only. `Shader` runs only in the app's
  `Backdrop` and takes at most 8 numbers. Only an interactive `Svg` can draw
  free-form shapes and animation in a pane.
- Each new `source` is a fresh sandboxed `srcdoc` iframe, blank until it
  loads, so swapping the SVG makes the whole drawing blink.
- The desktop ignores the size written inside the SVG. The `Svg` element needs
  `width` and `height` in pixels, and a pane reports its width only in columns
  (about 8.7 px each).
- No `pointer-events: none` is ever set, so whatever is painted on top takes
  the pointer, even an empty transparent Box.
- A Box's own `position: relative` is ignored, and a Box `key` plays no part
  in DOM identity.
- Inside the iframe, `prefers-color-scheme` follows the app's mode. The pane's
  own `Text` cannot follow it, and a pane's `backgroundColor` accepts only
  `"transparent"`.
- The SVG has a 128,000-character limit.

## Decision

We will draw the Viz as SVG with SMIL animation, projected to 2.5D, and
build it from these parts.

**2.5D projection, not a 3D model.** Positions are computed on a floor tilted
toward the viewer. Nearer things are larger and farther things smaller. The
Hub is a shaded sphere, each Lane gets a spoke and a badge on an outer ring
traced in the same perspective, and each Node is a sphere in its Lane's colour,
sized by use, over a shadow and tied by a thread. Nothing is modelled or
rotated. The tunables are `VIEW` and `PALETTE` in `hooks/lib/svg.ts`.

**Layers.** The pane is a group of Boxes. The call table and the Hooks lists
are ordinary pane `Text` under the drawing. The drawing itself is a stack of
`Svg` layers:

- The scene (floor, ring, spokes, Nodes, labels) is one SVG, rebuilt when
  something is added or changes.
- Recent scenes are kept under the new one, up to 3 deep, oldest first and each
  opaque, and dropped 600 ms after the last new one. This hides the blank load
  of each new frame.
- Each scene paints a solid backdrop in the palette's own muted colour (warm
  charcoal, or off-white going into beige), not the pane's, which the mod
  cannot read: the system `Canvas` colour was tried and is pure white or black
  on any themed pane. Left see-through, the stacked scenes add up (the pane
  darkens while scenes arrive and lightens as they settle) and ghost through
  each other.
- Colour is by class and CSS custom properties (`var()`), switched under
  `@media (prefers-color-scheme: light)`, so the drawing follows the app's mode.
  Element `style` attributes are left to the animations.

**Pulses are drawn once, in their own layers.** A Pulse is drawn when its
Activity starts, as SMIL motion along its Strand, and is never redrawn while it
plays. Each Pulse layer is its own absolute Box sized to its own SVG, directly
in the drawing group. No empty Box spans the drawing, so hover names and
tooltips on Nodes still reach the Nodes. A test checks that every absolute Box
holds an `Svg`. Pulse direction and colour: blue going out, green back on
success, red back on an error or a block. A new Node's sphere, shadow and tether
wait, hidden, until its first Pulse arrives.

**A fixed outer ring, with the interior scaled to fit.** The ring is constant
in size (`hub.r * VIEW.ringMin`), and the Hubs, Nodes and rings inside are
scaled about its centre to fit it (`fitRings`, `scaleAbout`). The view is the
ring alone: Lane badges and the row of subagent labels are slid inside the
ring's edges, and there is no side margin. The ring therefore fills a fixed
share (95%) of the pane however many Nodes arrive. The view box only grows
while things arrive and closes in once after `viewRelaxMs` (8 s) without
growth, and nothing is drawn before the first Activity. Anything held in
`viewBounds` counts toward the width, which is how a label row sticking out
past the ring once made the view 20% too wide.

**Sized for the Svg pane.** The `Svg` is given `width` and `height` in pixels
from the pane's columns at `DRAWING.pxPerColumn` (8.6, just under the measured
8.7, so it never overflows). Pane `Text` colours are chosen to read on both
backgrounds, since the mod is never told the mode. The drawing is held to a
budget (redraws per second, characters, Nodes shown per Hub), and a test holds
the worst case the model allows under 90% of the SVG limit.

## Consequences

- Benefits: it works in the desktop pane as measured, follows light and dark
  mode with no code of its own, keeps Pulses smooth across rebuilds without
  flicker, and keeps hover working. A rebuild never changes the ring's size, so
  the picture stays steady while Nodes arrive.
- Costs and risks:
  - The desktop's pane renderer was read from its own bundle, not from a
    contract. A change to it may break stacking, hover or sizing, and the fixes
    above would need redoing. The Phase 3 findings are the first place to look.
  - Each SVG swap restarts its SMIL clock when its frame has loaded, so a Pulse
    can jump by that load time. This is seen as an occasional stutter and is not
    fixed. Sending a new SVG only when a Node or Hub appears would reduce it, at
    the cost of a Pulse starting later than 100 ms.
  - Stacked frames cost memory, and an open idle pane rebuilds once a second
    and sends nothing when unchanged.
  - 2.5D is as far as it goes. There is no rotation and no true depth.
- Follow-up: the cross-fade between drawings (150 ms) may be shortened or
  dropped, and the Hub's sideways pivot slide at the start may read as motion.
  Neither is asked for. Owner: Oily Dodo Enterprises LLC.
- Revisit when: the desktop offers a drawing surface that can show free-form
  animation without a new iframe per change, or sets `pointer-events: none` on
  pane Boxes, either of which would make the stacking tricks unnecessary.

# Phase 3 handoff: the `/session-viz` pane on the desktop

> **Superseded** by `phase-4-handoff.md` (2026-11-28). Both open issues
> below are fixed, and several "desktop behaviours" here were wrong; see
> `phase-3-findings.md`, "Second session".

Written 2026-11-27 at the end of a long session, for a fresh session to pick up.
Read this first, then `phase-3-findings.md` (the spike as it stood before this
session).

## Where things are

- **Worktree:** `.claude/worktrees/session-activity-viz-seam-4-e7517f`
- **Branch:** `odent/session-activity-viz-phase-3-96716c`, all work committed
  and nothing pushed. Repo workflow: a branch, then a PR into `main`, which
  the user merges.
- **Mod folder:** `session-visualizer/`. Run these commands from it:
  - Test: `claude plugin test .`
  - Type-check: `node /Users/stephenvilotti/.npm/_npx/397d2194ba975aaa/node_modules/typescript/bin/tsc -p .`
  - Validate: `claude plugin validate .` (the author and icon warnings are
    known and expected)
- **Status:** 103 tests pass, the types check, and validation passes. The
  test harness is green; **the desktop pane is not**. See the open issues
  below.
- **Trying it:** the user runs `/session-viz demo` in the desktop app and watches
  the Viz pane. The `burst` demo is deterministic. Over 13 s it touches
  every Lane and spawns subagent `a1` at 4.6 s and `a2` (under `a1`) at
  6.1 s. They end at 10.5 s and 9 s.

## The user's standing rules

- No external tools or installs. No pushing.
- Commit only when the user says so. End each commit message with the
  model's `Co-Authored-By` line.
- Ask the user one question at a time.
- Hooks stay strictly passive and fail-open (ADR-0001): record, swallow
  errors, and always `return next(e)` with the original event.
- Mod READMEs must stay consistent across the claude-mods repo.
- The user is frustrated by trial-and-error loops. **Verify before claiming
  a fix**, and say plainly what is a guess.

## Open issues (the reason for this handoff)

### 1. Subagent Hubs do not show in the pane

When subagents spawn, the pane keeps showing only the main Hub. Nothing
ever appears in the lower part of the pane, where the subagents are laid
out. In the 10:06 recording, the drawing never changed at all after the
pane opened; only the Pulse layers moved.

**Ruled out:** the engine side. A probe test, using the
`register.test.tsx` harness to replay the user's exact sequence (`/session-viz
demo` three times over a full model), showed the pane is handed correct
drawings every time. By 7 s it has 3 Hubs and a height of 1,087 to 1,166
px; nothing is frozen and the sizes are fine. The desktop logs
(`~/Library/Logs/Claude/main.log`) say nothing about this pane.

**So the desktop is not showing what it is given.** Unconfirmed
explanations:
- (a) It shows only one of two `Svg`s with identical `source`. The "rest"
  drawing was an exact copy of the newest layer. It now carries a
  `<desc>rest</desc>` mark so the texts differ. The user tested that last
  change: **subagents still missing.**
- (b) A `key` on the drawings group Box (`key="drawings"`). Also removed in
  the last change; **still missing.**
- (c) The desktop keeps a rendered `Svg` at its first height, or clips a
  Box to its first in-flow child's height. A constant room-holder image
  (9:51 recording) visibly stayed 473 px and clipped everything below it.
- (d) Something about a relative-positioned in-flow child that is not one
  of the `frame-*` drawings.

**The last arrangement known to show subagents** (the 9:33 recording) was:

```tsx
<Box flexDirection="column">
  <Box>
    <Box>                                   {/* drawings group, unkeyed */}
      {layers.map((layer, i) => (
        <Box key={`frame-${layer.id}`} position={i === 0 ? 'relative' : 'absolute'} top={0} left={0}>
          <Svg source={layer.svg} width={w} height={h(layer)} alt="The Viz: ..." isInteractive />
        </Box>
      ))}
    </Box>
    <Box key="pulses" position="absolute" top={0} left={0} right={0} bottom={0}>
      {/* Pulse layers, each absolute */}
    </Box>
  </Box>
</Box>
```

Settling then dropped all but the newest layer (`layers.slice(-1)`).
**Known faults of that arrangement:**
- **A one-frame blank flash at settle.** The surviving layer flips from
  `absolute` to `relative`, and the desktop reloads it.
- **A size jump when a subagent opens.** The zoom started from the wrong
  shape; that is fixed in `svg.ts` (the zoom's start box uses the new
  aspect), independent of the arrangement.

**Suggested next step:** restore that arrangement exactly (it showed
subagents), confirm with a recording, then fix the settle flash in a way
that never changes a layer's `position`. For example, never drop the
in-flow layer while it is still the right size; only drop absolute ones.
Make one change per recording.

### 2. Hover names and tooltips stopped working

Hovering a Node used to show its name (CSS `.n:hover`) and a `<title>`
tooltip (count, last duration, result). Now neither works.

**The likely cause:** the engine docs for Box `position` say *"the
pointer on it is on its parent"* for an absolute Box. So only an in-flow
(relative) drawing can take hover.
- **Before:** after settling, the one layer left was relative, and hover
  worked when the pane was quiet.
- **Now:** every `frame-*` layer is absolute. The rest drawing is meant to
  be the in-flow one that takes hover, but it either isn't shown (see
  issue 1) or loses the pointer to the layers on top.
- **Also:** Pulse layers sit on top (absolute). Whether they block the
  pointer is unknown.

The engine offers no pointer-events control.

## Current design (as committed)

All in `hooks/register.tsx` (wiring, tunables, render) and `hooks/lib/*`.

- **Layout** (`layout.ts`):
  - **Lane order:** Model, Files, Shell, Web, **Agents**, MCP, **Hooks**,
    Skills, Permissions. Agents and Hooks were swapped, so Agents points
    down (70°).
  - **Subagents open below their parent:** side by side while they fit
    within the parent's drawn width, otherwise one below another. The
    drawing grows taller, not wider.
  - **Scatter:** `GEOMETRY.scatter = 2.5` (set in `register.tsx`).
- **Pivot** (`pivot.ts`): the Hub slides away from crowded Nodes.
  `holdPivot` has a dead zone and jumps straight to its target; the slide
  itself is animated inside the SVG.
- **Fan** (`fan.ts`): busy Lanes get wider slices. `holdFan` works the same
  way.
- **Motion inside the SVG** (`tween.ts`, `svg.ts`):
  - **How it works:** each frame draws everything at its target and
    carries a CSS `@keyframes m` slide (`--x`, `--y`) or a SMIL
    `<animate>` from wherever the previous frame left it.
  - **What slides:** Nodes, badges, Hub spheres, ring paths, spokes, the
    tie line and the viewBox (as a zoom).
  - **Tuning:** `MOTION.durMs = 450`.
- **Pulse layers** (`buildPulseSvg`):
  - **How they work:** each batch of Pulses is a transparent SVG drawn
    once, keyed `pulse-<id>`, and removed at `until`. Pulses are never in
    the main drawing.
  - **Timing:** visibility and motion run on one SMIL clock (`<set
    opacity>` plus `<animateMotion fill="freeze">`). A CSS-plus-SMIL mix
    caused a one-frame dot at the origin.
  - **Batching:** `TIMING.pulseBatchMs = 250`, with at most
    `pulseLayers = 16` alive at once.
- **Nodes wait for their Pulse:**
  - A new Node is drawn hidden (`opacity="0"`, then `@keyframes r`) until
    its outbound Pulse arrives. A known Node's running glow waits the same
    way.
  - This lives in `arrivals`, `waitingNew`, `drawnNodes` and `awaitPulse`
    in `register.tsx`.
- **The rest drawing** (`Frame.rest`): an interactive in-flow drawing meant
  to hold the room and take hover.
  - **When it changes:** it is replaced on an aspect change and at settle,
    then the absolute layers are dropped after `restCoverMs`.
  - **Status:** this is the part that is **not working on the desktop**
    (issues 1 and 2).
- **Speed:** `PULSE_SPEED = 0.3` in `register.tsx`, which the user set.
  The user had liked 1.0 earlier; confirm with them.

## Desktop behaviours learned (keep these)

Also saved in the user's auto-memory as `desktop-svg-pane-gotchas`.

- **Every new `source` reloads the frame:** each one on an `Svg
  isInteractive` loads a fresh sandboxed frame, and its animation clock
  starts at load. So anything animated across redraws restarts and hops,
  and no latency constant fixes it. The fix is to draw it once in a layer
  that is never redrawn.
- **Redrawn motion is steppy:** motion made by redrawing at 10 a second
  looks steppy, and the fix is to animate inside the SVG.
- **Changing `position` reloads:** changing a keyed Box's `position`
  reloads the `Svg` inside it (a one-frame blank).
- **An all-absolute Box has no size:** if every child is absolute, the Box
  is 0×0 and clips them. Span it with all four offsets.
- **Empty `alt` blanks the pane:** an `Svg` with `alt=""` most likely got
  the whole pane refused at the final check (a blank pane). The harness
  does not catch it.
- **The zoom start box:** when the pane height changes, a viewBox zoom must
  start from the old left, top and width at the **new** aspect.
- **Hover is lost on absolute Boxes:** the pointer goes to the parent, and
  there is no pointer-events control.
- **Never split visibility and motion across clocks:** don't drive one
  element's visibility with CSS and its motion with SMIL.

## How to look at what the pane really does

The test harness cannot show desktop rendering. What worked was the user
screen-recording `/session-viz demo` and analysing **every frame**: about 750
frames at 30 fps, never a few stills. The scripts are in
`docs/spike/video-tools/`.

- **Extracting frames:** they use only what ships with macOS: JXA with
  AVFoundation, and `python3` from the standard library. There is no
  ffmpeg, and Swift fails with an SDK mismatch.
- **Extract every frame:**
  `osascript -l JavaScript dense.js <mov> <outdir> <start> <end> 0.0333 <maxSize> <cropX> <cropY> <cropW> <cropH>`
  writes uncompressed TIFFs.
- **Find spikes:**
  `python3 diff.py <outdir>` prints the frame-to-frame change. A spike that
  snaps back is a glitch.
- **Find one-frame dots:**
  `python3 blink.py <toolsdir> <outdir> x0 y0 x1 y1` finds things that
  switch on for one frame; `where.py` locates them.
- **Look at frames:**
  `python3 sheet2.py <toolsdir> <outdir> out.tif <cols> <frame indexes...>`
  makes a contact sheet (`zoom.py` makes a magnified one). Convert it with
  `sips -s format png out.tif --out out.png` and view it.
- **Recordings so far:**
  - `~/Desktop/Screen Recording 2026-11-27 at 9.33.52 PM.mov`: the
    arrangement that showed subagents.
  - `/Volumes/personal_folder/screen-shots/Screen Recording 2026-11-27 at 9.51.09 PM.mov`
  - `/Volumes/personal_folder/screen-shots/Screen Recording 2026-11-27 at 10.06.35 PM.mov`

## Not started

- **Findings doc:** `phase-3-findings.md` is not yet updated for this
  session's changes. This file stands in for it until then.
- **Undecided:** the Session Strands rename, and Phase 4 (live hook timing
  plus a slowest-hooks list).
- **Phase 5:** ADR 0002, the README and the PR.

# Handoff into Phase 4: the `/session-viz` pane after Phase 3

Written 2026-11-28 for a fresh session. Read this first, then
`phase-3-findings.md` (its "Second session" section is the current truth).
`phase-3-handoff.md` is superseded and kept for history.

## Where things are

- **Worktree:** `.claude/worktrees/viz-mod-phase-3-handoff-91d7d0`
- **Branch:** `odent/viz-phase-3-fixes`, made from
  `odent/session-activity-viz-phase-3-96716c`. All work is committed;
  nothing is pushed. Repo workflow: a branch, then a PR into `main`, which
  the user merges.
- **Mod folder:** `session-visualizer/`. Run these from it:
  - Test: `claude plugin test .` (116 pass)
  - Type-check: `node /Users/stephenvilotti/.npm/_npx/397d2194ba975aaa/node_modules/typescript/bin/tsc -p .`
    (needs `.claude-plugin/types/`, which the engine writes when it loads
    the mod; it is git-ignored)
  - Validate: `claude plugin validate .` (the author warning is known)
- **Loading it in the app:** the user's dev-mods folder held a symlink to
  this worktree's mod folder, so edits reloaded at the end of each turn. A
  new session gets its own dev-mods folder; relink or load with
  `--plugin-dir` if hot reload is wanted.
- **Trying it:** the user runs `/session-viz reset`, then `/session-viz demo`, and watches
  the Viz pane. `burst` (13 s) touches every Lane and spawns subagents
  `a1` (Explore) and `a2` (general-purpose, under `a1`).

## The user's standing rules

- No external tools or installs. No pushing.
- Commit only when the user says so. End each commit message with the
  model's `Co-Authored-By` line.
- Ask the user one question at a time.
- Hooks stay strictly passive and fail-open (ADR-0001): record, swallow
  errors, and always `return next(e)` with the original event.
- Mod READMEs must stay consistent across the claude-mods repo
  (`MOD-README-TEMPLATE.md` at the repo root).
- The user is frustrated by trial-and-error loops. **Verify before claiming
  a fix**, and say plainly what is a guess.

## State: everything the user asked for works

Seen by the user in the desktop app, in both light and dark mode:

- Hover names and tooltips on Nodes.
- Every call pulses on the main Hub: blue out, green back on success, red
  back on an error or block.
- Subagents as labels on strands from the Agents badge, glowing while they
  work, fading once done or dormant.
- The call table under the drawing: the last 10 calls, with green/red
  Result and a green-to-red Took scale.
- New Nodes appear with their shadow and tether when the Pulse arrives.
- A steady first draw (grow-only view box), and `/session-viz reset`.

## Where the code is

- `hooks/register.tsx`: wiring, tunables (`TIMING`, `DRAWING`, `BUDGET`,
  `PULSE_SPEED = 0.3`), the `agent.spawn` and `tool.call` hooks, the held
  view box (`holdView`), `reset`, and the Pane render with the call table.
- `hooks/lib/model.ts`: Hubs, Nodes, subagents (`AgentData`) and the call
  log (`LogData`); `agentLight` decides glow and fade.
- `hooks/lib/svg.ts`: the drawing. `PALETTE` (dark) and `LIGHT_PALETTE`,
  switched by CSS custom properties in the SVG; subagent labels
  (`agentRow`, `placeAgents`, `drawAgents`); Pulse gradients.
- `hooks/lib/table.ts`: the table's colours, picked to read on both pane
  backgrounds since pane Text cannot follow the mode.
- `types/index.d.ts`: the `$.state` contract (`model-3`, `frame-6`).

## How to check what the desktop really shows

The test harness cannot show desktop rendering. Two ways worked:

- **Screen recordings, every frame:** the scripts in `video-tools/` (see
  `phase-3-handoff.md`, "How to look at what the pane really does").
- **The replay harness** (not committed; it was in the old session's
  scratchpad and is tied to this app build): slices of the desktop's own
  renderer, run in the built-in browser over Pane trees printed by a test.
  Rebuild it only if a desktop-only problem comes back. The renderer facts
  it found are in `phase-3-findings.md` and the user's auto-memory
  (`desktop-svg-pane-gotchas`).

## Possible polish (not asked for)

- Cross-fade double images between drawings (150 ms); shorten or drop.
- The Hub's sideways pivot slide at the start.
- Lane names in the table in their badge colours.
- The Phase 3 stutter and idle-rebuild notes in the findings.

## Next

1. **Decide the Session Strands rename** with the user (open since the
   Phase 3 gate).
2. **Phase 4:** live hook timing, and a slowest and timed-out hooks list in
   the pane (below the call table).
3. **Phase 5:** ADR 0002 (how the Viz is drawn, from
   `phase-3-findings.md`), the mod's README from the repo template, and the
   PR into `main`.

# Handoff into Phase 4: the `/session-viz` pane after Phase 3

> **Superseded** (2026-11-30). Phase 4a (Hooks), Phase 4b (the Model and
> Permissions Lanes) and Phase 5 (ADR-0002, the READMEs and the marketplace
> entry) are all merged to `main` (PRs 7, 8 and 9). The worktree and branch
> named below no longer exist, and the "nothing is pushed" and "the user
> merges" workflow notes no longer apply. For the current state read `README.md`, the
> ADRs in `docs/adr/` and `phase-3-findings.md` ("Second session"). Kept for
> history, like `phase-3-handoff.md`.

Written 2026-11-28 for a fresh session. Read this first, then
`phase-3-findings.md` (its "Second session" section is the current truth).
`phase-3-handoff.md` is superseded and kept for history.

## Where things are

- **Worktree:** `.claude/worktrees/pensive-swirles-d46850`
- **Branch:** `odent/pensive-swirles-d46850`, which holds all the Phase 3
  work plus the rename commit on top. Nothing is pushed. Repo workflow: a
  branch, then a PR into `main`, which the user merges. (The older branch
  `odent/viz-phase-3-fixes` is the Phase 3 tip without the rename.)
- **Mod folder:** `session-visualizer/`. Run these from it:
  - Test: `claude plugin test .` (116 pass)
  - Type-check: `node /Users/stephenvilotti/.npm/_npx/397d2194ba975aaa/node_modules/typescript/bin/tsc -p .`
    (needs `.claude-plugin/types/`, which is git-ignored. If it is missing,
    copy it from another worktree's mod folder or let the engine write it
    by loading the mod; without it tsc fails AND emits stray `.js` files
    next to the sources, which must be deleted)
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

## Decisions made on 2026-11-28 (the planning session)

- **Name:** not "Session Strands". The mod is **Session Visualizer**
  (`session-visualizer`), consistent in folder, `plugin.json`, glossary
  heading, `GLOSSARY-MAP.md` and the marketplace entry (still to add).
  Strand stays a glossary term. Done and committed.
- **Command:** `/session-viz` (was `/viz`), with `reset`, `demo`, `stats`
  as subcommands. Engine command names are one word (letters, digits, `_`,
  `-`), so `/s viz` or `/ODENT viz` would register `s` or `odent` with `viz`
  as an argument; rejected. Done and committed.
- **Hook timing is per event, not per hook.** The engine's types give one
  time per `classic.<Event>` firing, no per-hook attribution. The user
  accepted that.
- **Scope:** Phase 4a is Hooks only; Phase 4b is the Model and Permissions
  Lanes (still demo-only). `tool.call` already feeds Files, Shell, Web,
  Skills, Agents and MCP live.
- **Both hook lists stacked** under the call table so the user can compare
  them and may drop one later.

## Phase 4a plan (the user approved the shape; no code written yet)

Pure logic first, tests first (`hooks/lib/hooktiming.ts`, lists in
`table.ts`), a `model-4` state shape, then wiring.

1. One passive `classic.*` hook: time `await next(e)` with
   `performance.now()`; record event, what it ran for (the tool, or
   "turn") and the result; swallow errors; return the engine's result
   untouched (ADR-0001).
2. Limits: read `$.settings.read({ key: 'hooks' })` once and again at
   session start. A hook with no timeout is taken as 60 s (a guess to
   check). A run counts as timed out when it reaches the shortest timeout
   configured for that event.
3. Hooks Lane goes live: one Node per event, tinted by how close its last
   run came to its limit. Hover: runs, slowest, last time, limit, and the
   hooks configured for that event as candidates.
4. Two lists under the call table: (a) the 5 worst runs, with Time, Event,
   For, Took, Limit and Result, timed-out runs pinned to the top in red and
   Took on the call table's green-to-red scale against the limit; (b) one
   row per event with runs, slowest, average and timeouts.
5. `/session-viz demo` fills both lists (the demo already plays a 5 s
   timeout).
6. Tests: results pass through unchanged, a thrown error never reaches the
   session, nothing is denied or rewritten. Then tests, tsc and validate,
   then **the user checks it in the app** (gate B for Hooks).

**Guesses to verify, not assume** (tell the user if either is wrong):

- Whether plugin hooks (such as ECC's) run beneath the mod and so are
  timed. The types say the chain is [managed settings hooks, ...hooks
  modules, other settings hooks as core]; managed hooks sit above and are
  not timed.
- Whether hooks on one event run in parallel, so an event's time is about
  its slowest hook. That changes how "timed out" reads.

## Next

1. **Phase 4a** as above, in a fresh session. Ask the user one question at
   a time; do not commit until told.
2. **Phase 4b:** Model and Permissions Lanes (plan it with the user after
   4a passes).
3. **Phase 5:** ADR 0002 (how the Viz is drawn, from `phase-3-findings.md`),
   the mod's README from the repo template, the root `README.md` and
   `marketplace.json` entries, and the PR into `main`.

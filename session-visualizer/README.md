# session-visualizer

A Claude Code mod that draws a live, animated picture of everything a session
does, in a pane beside the chat. Pulses ride strands from the session out to
files, shell, web, hooks, models, permissions and more, so you can see what is
happening and what is slow.

## Install

Needs Claude Code with the `claude` command on your PATH. If you have only the
desktop app, install the command-line tool once; the desktop app does not add
it by itself.

In a Claude Code session, desktop app or terminal:

```
/plugin install session-visualizer --marketplace oily-dodo/claude-mods
```

Or from a shell:

```bash
claude plugin install session-visualizer --marketplace oily-dodo/claude-mods
```

Start a new session afterwards to see it.

## Using it

Type `/session-viz` to open the pane, and type it again to close it. Activity
is collected whether or not the pane is open.

| Command | What it does |
| --- | --- |
| `/session-viz` | Opens or closes the pane (and resumes a frozen one). |
| `/session-viz demo [burst\|rate\|flood\|nodes]` | Plays made-up Activity so you can see it work. `burst` (the default) is a 13 s tour of every Lane. `rate` is 20 Activities a second for 30 s, `flood` is 500 in 2 s, and `nodes` is 200 distinct files in 4 s. |
| `/session-viz hooks [on\|off]` | Shows or hides the two Hooks lists (the slowest runs, and one row per event) under the call table. They are hidden at first; with no argument it toggles. |
| `/session-viz stats [reset]` | Prints the Viz's own meter: handler time, events and redraws a second, SVG size, Nodes, Pulses, model requests, tokens and permission checks, recording errors. `reset` starts the meter again. |
| `/session-viz reset` | Clears the drawing, the call table and any demo back to an empty pane. Activity is collected again from then. |

## What you see

The main session is the Hub in the middle of a tilted floor. Around the outer
ring sit nine Lanes: Model, Files, Shell, Web, Hooks, MCP, Agents, Skills and
Permissions. Each thing the session touches is a Node on its Lane, bigger the
more it is used. Every call sends a Pulse along its strand: blue going out,
green coming back on success, red on an error or a block. Hover a Node for its
name and details.

Subagents appear as labels on strands from the Agents badge. They glow while
they work and fade once they are done.

Under the drawing:

- **The call table:** the last 10 calls, with Time, Lane, Call, Agent, Took,
  In, Out and Result. Took runs from green to red (green up to 500 ms, red at
  5 s), and Result is green for ok and red for an error. In and Out are the
  uncached input and output tokens of a model request. The table shrinks to
  fit the pane (the Call and Agent columns give way first) and shows every
  column down to about 65 columns wide; a narrower pane scrolls it sideways.
- **The Hooks lists** (`/session-viz hooks on`): the five slowest hook runs
  with their limits, and a row per hook event with runs, slowest, average and
  timeouts. A run that reaches its timeout is shown in red. Each list shrinks
  and then scrolls sideways the same way.
- **A token total** in the top-left corner of the drawing, with a hover.

The Permissions Lane records every verdict the engine reports for a call: allow,
ask or deny. A Permissions Node turns amber once any call to that tool was asked
about, and red once one was denied.

## What is checked and what is open

Checked on 2026-11-30 against a real session in another project:
`/session-viz stats` 37 minutes after the meter was reset, with no demo run (85
permission checks, 65 model requests, 1,028 events).

From the stats:

- **Allow verdicts are recorded, not only asks.** 42 of the 85 checks returned
  allow, 39 ask and 4 deny. The count cannot tell an automatic allow from a
  re-check that returns allow after the person approved an ask, so it does not
  settle whether calls the mode allows by itself are all counted. It also does
  not show that every call is checked, since `stats` does not count tool calls.
- **The Viz's own recording step is cheap.** The meter timed that step at 0.05
  ms at the 95th percentile over its last 512 recordings (budget 2 ms). It times
  the step that records the start or end of an Activity or a subagent. It does
  not time the permission tallies, the model cost added up after a stream ends,
  hook-run recording, redraws or the wait on the engine, so it is not the whole
  time the mod adds to a call.

Read from the code, not seen in a real session:

- **The mod does not hold back or reorder the reply stream's chunks.** The
  turn-step hook passes the stream through untouched with `yield*`. It records
  the request's start before the stream begins and its cost after the stream
  ends, both outside the chunk path. The meter times the start and end recording
  but not the cost step. The SDK types say a streaming hook's time budget counts
  its own code alone. This is not a timing test with the mod switched off.
- **A response that names the model differently does not add a Node.** A Model
  Node is keyed by the name the request asked for. Two different requested names
  for one model would still be two Nodes, and the counts in the hover follow the
  name in the response.

Still open:

- Whether the turn-step event fires for subagents and fallback requests. If not,
  the token total is incomplete. The SDK types document the event as firing for
  "main's or a subagent's" request (it carries an agent id), but a real subagent
  run has not been seen, and `stats` does not count subagents. To test it, run
  one and look for a Model row in the call table with an Agent other than `main`.
- Whether the session cost carries tokens. The token hover shows no cost
  estimate.
- Whether the engine's permission verdict carries a reason and a rule in a real
  session. A tool's hover shows the last reason and rule when it does (cut to 80
  characters); this has not been checked in a real session.

Not built: a cost estimate.

## What it touches

It only watches (see [ADR-0001](docs/adr/0001-observe-only-and-fail-open.md)).
It reads the events the engine sends it: tool calls, permission checks, model
turn steps (model name, timing and token counts), hook runs and subagent starts.
It reads your `hooks` settings once a session to learn each hook's timeout. It
never denies or rewrites a call and never holds one up on purpose (its own
bookkeeping takes a little time, see above), and if recording fails the session
carries on. It saves its own state with Claude Code, registers the
`/session-viz` command and draws its own pane. It makes no network requests,
writes no files and sends no prompts.

## Tuning

Everything lives in `hooks/register.tsx`:

- **Timing:** `TIMING`, how often and how long the drawing settles and fades.
- **Drawing size and speed:** `DRAWING` (pixels per pane column) and
  `PULSE_SPEED`.
- **Limits:** `BUDGET`, the redraws, characters and Nodes the drawing may use.

The look (the tilt, the ring and the colours for dark and light) is in
`hooks/lib/svg.ts`: `VIEW` and `PALETTE`. How the drawing is built, and why, is
in [ADR-0002](docs/adr/0002-how-the-viz-is-drawn.md).

## License

[MIT](LICENSE)

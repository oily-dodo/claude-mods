import type { Activity } from './activity'
import { labelFor } from './labels'
import type { Result } from './model'
import type { HookRun } from './hooktiming'
import type { Lane } from './types'

// Scripted, made-up Activities for `/session-viz demo`. The same scripts are the input
// of the stress tests, so what the person watches is what the tests measure.
// Pure: each script is a list of steps at fixed times, nothing random.

export type Step = { at: number } & (
  | { kind: 'start'; activity: Activity }
  | { kind: 'end'; id: string; result: Result }
  | { kind: 'spawn'; hub: string; parent: string; type: string }
  | { kind: 'endHub'; hub: string }
  | { kind: 'hook'; run: Omit<HookRun, 'id' | 'at'> }
  // A model request's tokens, once it has answered (`id` is its Activity).
  | { kind: 'usage'; id: string; model: string; ms: number; input: number; output: number; cacheRead: number; cacheWrite: number }
  // The engine's verdict on a tool call, for the Permissions Lane's tint and hover.
  | { kind: 'verdict'; tool: string; decision: 'allow' | 'ask' | 'deny'; reason?: string; rule?: string }
)

export const SCENARIOS = {
  // About 13 s across all nine Lanes: a failure, a hook timeout, a subagent
  // and a nested one.
  burst: 'a short tour of every Lane',
  // 20 Activities per second for 30 seconds.
  rate: '20 Activities per second for 30 s',
  // 500 Activities in 2 seconds.
  flood: '500 Activities in 2 s',
  // 200 distinct file Nodes in 4 seconds.
  nodes: '200 distinct Nodes',
} as const
export type Scenario = keyof typeof SCENARIOS

export const isScenario = (name: string): name is Scenario =>
  Object.hasOwn(SCENARIOS, name)

// Builds steps for one run. `run` prefixes every id, so two runs never share
// an Activity or a Hub.
// `withTokens`: each model request also reports made-up tokens (the burst tour
// shows the token total; the stress scripts leave it out and keep their counts).
function builder(run: string, withTokens = false) {
  const steps: Step[] = []
  let count = 0

  // One Activity from `at` to `at + ms`, made the way a real one is labelled.
  const act = (
    at: number,
    ms: number,
    lane: Lane,
    raw: string,
    options: { hub?: string; result?: Result; hover?: string } = {},
  ): void => {
    const shown = labelFor(lane, raw)
    const id = `${run}-${++count}`
    steps.push({
      at,
      kind: 'start',
      activity: {
        id,
        agentId: options.hub === undefined ? null : `${run}-${options.hub}`,
        lane,
        key: lane === 'Files' ? shown.hover : shown.label,
        label: shown.label,
        hover: options.hover ?? shown.hover,
      },
    })
    steps.push({ at: at + ms, kind: 'end', id, result: options.result ?? 'ok' })
    // A model request reports tokens too: made-up, but the same every run.
    if (withTokens && lane === 'Model') {
      steps.push({
        at: at + ms,
        kind: 'usage',
        id,
        model: raw,
        ms,
        input: 2_400 + count * 310,
        output: 700 + count * 95,
        cacheRead: 38_000 + count * 8_500,
        cacheWrite: 1_100 + count * 120,
      })
    }
  }
  const spawn = (at: number, hub: string, parent: string, type: string): void => {
    steps.push({
      at,
      kind: 'spawn',
      hub: `${run}-${hub}`,
      parent: parent === 'main' ? 'main' : `${run}-${parent}`,
      type,
    })
  }
  const endHub = (at: number, hub: string): void => {
    steps.push({ at, kind: 'endHub', hub: `${run}-${hub}` })
  }
  // A hook event's run: its Node on the Hooks Lane, and the timed run for the lists.
  const hookRun = (at: number, ms: number, event: string, forWhat: string, limitMs: number | null): void => {
    const timedOut = limitMs !== null && ms >= limitMs
    act(at, ms, 'Hooks', event, { result: timedOut ? 'error' : 'ok' })
    steps.push({
      at: at + ms,
      kind: 'hook',
      run: { event, forWhat, ms, limitMs, outcome: timedOut ? 'timeout' : 'ok' },
    })
  }
  // A permission check on `tool` from `at` to `at + ms`: its Node on the
  // Permissions Lane, and the verdict that tints it (a denial is a failure).
  const check = (
    at: number,
    ms: number,
    tool: string,
    decision: 'allow' | 'ask' | 'deny',
    extra: { reason?: string; rule?: string } = {},
  ): void => {
    act(at, ms, 'Permissions', tool, { result: decision === 'deny' ? 'error' : 'ok' })
    steps.push({ at: at + ms, kind: 'verdict', tool, decision, ...extra })
  }
  // Stable order: by time, and in the order written when times tie.
  const done = (): Step[] =>
    steps.map((step, i) => ({ step, i })).sort((a, b) => a.step.at - b.step.at || a.i - b.i).map(({ step }) => step)

  return { act, check, hookRun, spawn, endHub, done }
}

function burst(run: string): Step[] {
  const { act, check, hookRun, spawn, endHub, done } = builder(run, true)

  act(0, 2_500, 'Model', 'claude-opus-5-5')
  hookRun(300, 120, 'UserPromptSubmit', 'turn', 60_000)
  act(600, 300, 'Skills', 'tdd')
  act(900, 200, 'Files', '/repo/hooks/register.tsx')
  act(1_000, 150, 'Files', '/repo/hooks/lib/model.ts')
  act(1_100, 150, 'Files', '/repo/hooks/lib/layout.ts')
  // A settings hook that runs into its 5 s timeout.
  hookRun(1_300, 5_000, 'PreToolUse', 'Bash', 5_000)
  hookRun(2_200, 420, 'PreToolUse', 'Read', 5_000)
  hookRun(3_000, 2_600, 'PreToolUse', 'Bash', 5_000)
  // The mode allows Bash by itself; a Write is asked about; a fetch is denied.
  check(1_400, 1_200, 'Bash', 'allow')
  check(2_000, 800, 'Write', 'ask', { reason: 'Writing outside the project needs your OK' })
  check(4_200, 700, 'WebFetch', 'deny', { reason: 'Blocked by a rule', rule: 'WebFetch(domain:evil.example)' })
  act(2_700, 300, 'Shell', 'git status')
  // A failure: its return Pulse is red.
  act(3_100, 1_100, 'Shell', 'npm test', { result: 'error' })
  act(3_300, 700, 'Web', 'https://docs.example.com/guide?q=1')
  act(3_600, 800, 'MCP', 'notion')

  // A subagent, and one it spawns in turn.
  act(4_500, 6_500, 'Agents', 'Explore')
  spawn(4_600, 'a1', 'main', 'Explore')
  act(5_000, 200, 'Files', '/repo/README.md', { hub: 'a1' })
  act(5_300, 200, 'Shell', 'ls -la', { hub: 'a1' })
  act(5_600, 1_400, 'Model', 'claude-haiku-5-5', { hub: 'a1' })
  act(6_000, 3_500, 'Agents', 'general-purpose', { hub: 'a1' })
  spawn(6_100, 'a2', 'a1', 'general-purpose')
  act(6_500, 700, 'Web', 'https://example.org/page', { hub: 'a2' })
  act(7_300, 200, 'Files', '/repo/docs/GLOSSARY.md', { hub: 'a2' })
  act(7_600, 600, 'MCP', 'slack', { hub: 'a2' })
  endHub(9_000, 'a2')
  act(9_600, 200, 'Files', '/repo/notes.md', { hub: 'a1' })
  endHub(10_500, 'a1')

  hookRun(11_200, 150, 'PostToolUse', 'Bash', 30_000)
  hookRun(11_400, 1_900, 'Stop', 'turn', 60_000)
  // The session switches model: a third Model Node with its own count.
  act(11_500, 1_500, 'Model', 'claude-sonnet-5-5')

  return done()
}

// A short, fixed set of things each Lane touches, so a steady stream keeps
// hitting the same Nodes the way a real session does.
const REPERTOIRE: readonly [Lane, string][] = [
  ['Model', 'claude-opus-5-5'],
  ['Files', '/repo/src/a.ts'],
  ['Files', '/repo/src/b.ts'],
  ['Files', '/repo/src/c.ts'],
  ['Shell', 'git diff'],
  ['Shell', 'npm test'],
  ['Web', 'https://docs.example.com/'],
  ['Hooks', 'PreToolUse'],
  ['Hooks', 'PostToolUse'],
  ['MCP', 'notion'],
  ['Agents', 'Explore'],
  ['Skills', 'tdd'],
  ['Permissions', 'Bash'],
]

// `count` Activities, one every `everyMs`, cycling through the repertoire.
function stream(run: string, count: number, everyMs: number, baseMs: number): Step[] {
  const { act, done } = builder(run)
  for (let i = 0; i < count; i++) {
    const [lane, raw] = REPERTOIRE[(i * 7) % REPERTOIRE.length]!
    act(i * everyMs, baseMs + ((i * 37) % 4) * 50, lane, raw, {
      result: i % 23 === 22 ? 'error' : 'ok',
    })
  }

  return done()
}

function nodes(run: string): Step[] {
  const { act, done } = builder(run)
  for (let i = 0; i < 200; i++) act(i * 20, 100, 'Files', `/repo/demo/file-${i}.ts`)

  return done()
}

export function script(scenario: Scenario, run: string): Step[] {
  switch (scenario) {
    case 'burst':
      return burst(run)
    case 'rate':
      return stream(run, 600, 50, 150)
    case 'flood':
      return stream(run, 500, 4, 100)
    case 'nodes':
      return nodes(run)
  }
}

// How long a script runs, to its last step.
export const lengthOf = (steps: readonly Step[]): number =>
  steps.reduce((most, step) => Math.max(most, step.at), 0)

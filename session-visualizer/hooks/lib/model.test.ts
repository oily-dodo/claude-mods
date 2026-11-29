import { expect, test } from 'claude-code/testing'

import type { Activity } from './activity'
import {
  DEFAULTS,
  createModel,
  endAgent,
  finish,
  record,
  setHover,
  setTokens,
  snapshot,
  spawnAgent,
  sweep,
} from './model'

const modelCall = (id = 'm1'): Activity => ({
  id,
  agentId: null,
  lane: 'Model',
  key: 'claude-opus-5-5',
  label: 'claude-opus-5-5',
  hover: 'claude-opus-5-5',
})

test('a permission verdict touches its Node but never takes a row of the call table', () => {
  const model = record(createModel(), { ...modelCall('p1'), lane: 'Permissions', key: 'Bash', label: 'Bash' }, 1000)
  const view = snapshot(model, 1000)
  expect(view.log).toEqual([])
  expect(view.hubs[0]?.lanes.find(lane => lane.lane === 'Permissions')?.nodes).toMatchObject([{ key: 'Bash', count: 1 }])
})

test('a table row starts with no tokens, and a call that has none keeps it so', () => {
  const model = record(record(createModel(), read(), 1000), modelCall(), 1100)
  for (const row of snapshot(model, 1100).log) {
    expect(row.tokensIn).toBeNull()
    expect(row.tokensOut).toBeNull()
  }
})

test("setTokens puts a request's tokens on its row and on no other", () => {
  let model = record(record(createModel(), read(), 1000), modelCall(), 1100)
  model = setTokens(model, 'm1', 120, 45)
  const rows = snapshot(model, 1100).log
  expect(rows.find(row => row.id === 'm1')).toMatchObject({ tokensIn: 120, tokensOut: 45 })
  expect(rows.find(row => row.id === 't1')).toMatchObject({ tokensIn: null, tokensOut: null })
})

test('setTokens on a row that is not in the table changes nothing', () => {
  const model = record(createModel(), modelCall(), 1000)
  expect(setTokens(model, 'nope', 1, 2)).toEqual(model)
})

test('setTokens never changes the model it was given', () => {
  const model = record(createModel(), modelCall(), 1000)
  const before = JSON.stringify(model)
  setTokens(model, 'm1', 1, 2)
  expect(JSON.stringify(model)).toBe(before)
})

test('a row keeps its tokens through finish', () => {
  let model = record(createModel(), modelCall(), 1000)
  model = setTokens(model, 'm1', 10, 20)
  model = finish(model, 'm1', 'ok', 1500)
  expect(snapshot(model, 1500).log[0]).toMatchObject({ tokensIn: 10, tokensOut: 20, durationMs: 500 })
})

const read = (id = 't1', key = '/p/a.ts'): Activity => ({
  id,
  agentId: null,
  lane: 'Files',
  key,
  label: key.split('/').pop() ?? key,
  hover: key,
})

test('a started activity puts a running Node on its Lane under the main Hub', () => {
  const model = record(createModel(), read(), 1000)
  const [hub] = snapshot(model, 1000).hubs

  expect(hub).toMatchObject({ id: 'main', parent: null })
  const files = hub?.lanes.find(lane => lane.lane === 'Files')
  expect(files?.nodes).toMatchObject([
    { key: '/p/a.ts', label: 'a.ts', count: 1, isRunning: true },
  ])
})

test('touching the same Node again raises its count; a different one adds a Node', () => {
  let model = record(createModel(), read('t1', '/p/a.ts'), 1000)
  model = record(model, read('t2', '/p/a.ts'), 2000)
  model = record(model, read('t3', '/p/b.ts'), 3000)

  const files = snapshot(model, 3000).hubs[0]?.lanes.find(l => l.lane === 'Files')
  expect(files?.nodes.map(node => [node.key, node.count])).toEqual([
    ['/p/a.ts', 2],
    ['/p/b.ts', 1],
  ])
})

test('finishing an activity stops its Node running and keeps how it went', () => {
  let model = record(createModel(), read('t1'), 1000)
  model = finish(model, 't1', 'error', 1450)

  const node = snapshot(model, 1450).hubs[0]?.lanes.find(l => l.lane === 'Files')
    ?.nodes[0]
  expect(node).toMatchObject({
    isRunning: false,
    lastResult: 'error',
    lastDurationMs: 450,
  })
})

// The only Files Node of the main Hub, as drawn at `now`.
const filesNode = (model: Parameters<typeof snapshot>[0], now: number) =>
  snapshot(model, now).hubs[0]?.lanes.find(l => l.lane === 'Files')?.nodes[0]

test('a running Node is at full brightness; an idle one dims but never vanishes', () => {
  const running = record(createModel(), read('t1'), 0)
  expect(filesNode(running, DEFAULTS.decayMs * 5)?.brightness).toBe(1)

  const idle = finish(running, 't1', 'ok', 10)
  const soon = filesNode(idle, 100)?.brightness ?? 0
  const later = filesNode(idle, DEFAULTS.decayMs)?.brightness ?? 0
  const muchLater = filesNode(idle, DEFAULTS.decayMs * 100)?.brightness ?? 0

  expect(soon).toBeGreaterThan(later)
  expect(later).toBeGreaterThanOrEqual(muchLater)
  expect(muchLater).toBeGreaterThan(0)
})

test('a Node touched often is brighter than one touched once, at the same idle time', () => {
  const touchedOnce = finish(record(createModel(), read('t0'), 0), 't0', 'ok', 5)

  let touchedOften = createModel()
  for (let n = 0; n < 5; n++) {
    touchedOften = record(touchedOften, read(`t${n}`), n)
    touchedOften = finish(touchedOften, `t${n}`, 'ok', n + 1)
  }

  const once = filesNode(touchedOnce, 5000)?.brightness ?? 0
  const often = filesNode(touchedOften, 5000)?.brightness ?? 0
  expect(often).toBeGreaterThan(once)
  expect(often).toBeLessThanOrEqual(1)
})

test('past the cap, the longest-idle Node merges into a "+N more" count', () => {
  let model = createModel({ maxNodes: 3 })
  for (const [n, name] of ['a', 'b', 'c', 'd'].entries()) {
    model = record(model, read(`t${n}`, `/p/${name}.ts`), n * 10)
    model = finish(model, `t${n}`, 'ok', n * 10 + 1)
  }

  const files = snapshot(model, 100).hubs[0]?.lanes.find(l => l.lane === 'Files')
  expect(files?.nodes.map(node => node.label)).toEqual(['b.ts', 'c.ts', 'd.ts'])
  expect(files?.merged).toBe(1)
})

test('a running Node is never merged away, even past the cap', () => {
  let model = createModel({ maxNodes: 2 })
  for (const [n, name] of ['a', 'b', 'c'].entries()) {
    model = record(model, read(`t${n}`, `/p/${name}.ts`), n)
  }

  const files = snapshot(model, 10).hubs[0]?.lanes.find(l => l.lane === 'Files')
  expect(files?.nodes).toHaveLength(3)
  expect(files?.merged).toBe(0)
})

test("a subagent's calls are drawn on the main Hub; it gets a label of its own instead of a Hub", () => {
  let model = record(createModel(), read('t1'), 0)
  model = spawnAgent(model, 'a1', null, 'Explore', 5)
  model = record(model, { ...read('t2', '/p/b.ts'), agentId: 'a1' }, 10)

  const view = snapshot(model, 20)
  expect(view.hubs.map(hub => hub.id)).toEqual(['main'])
  const files = view.hubs[0]?.lanes.find(lane => lane.lane === 'Files')
  expect(files?.nodes.map(node => node.key)).toEqual(['/p/a.ts', '/p/b.ts'])
  expect(view.agents).toEqual([{ id: 'a1', label: 'Explore', isActive: true, opacity: 1 }])
})

test('a subagent seen first by a call is named once its spawn says what it is', () => {
  let model = record(createModel(), { ...read('t1'), agentId: 'agent-123456789' }, 0)
  expect(snapshot(model, 1).agents[0]?.label).toBe('agent-12…')
  model = spawnAgent(model, 'agent-123456789', null, 'general-purpose', 2)
  expect(snapshot(model, 3).agents[0]?.label).toBe('general-purpose')
  // The table names it too, even for the call made before the name was known.
  expect(snapshot(model, 3).log[0]?.agent).toBe('general-purpose')
})

test("a subagent's label glows while it works, then fades once it ends or goes dormant", () => {
  const spawned = spawnAgent(record(createModel(), read('t1'), 0), 'a1', null, 'Explore', 5)
  const light = (model: Parameters<typeof snapshot>[0], now: number) => snapshot(model, now).agents.find(agent => agent.id === 'a1')

  // Working: a call is running in it, however long that takes.
  const working = record(spawned, { ...read('t2', '/p/b.ts'), agentId: 'a1' }, 10)
  expect(light(working, 1_000_000)).toMatchObject({ isActive: true, opacity: 1 })

  // Dormant: nothing running and quiet for `agentDormantMs`, then fading.
  const quiet = finish(working, 't2', 'ok', 20)
  expect(light(quiet, 20 + DEFAULTS.agentDormantMs - 1)).toMatchObject({ isActive: true, opacity: 1 })
  const fading = light(quiet, 20 + DEFAULTS.agentDormantMs + DEFAULTS.agentFadeMs / 2)
  expect(fading?.isActive).toBe(false)
  expect(fading?.opacity).toBeGreaterThan(0)
  expect(fading?.opacity).toBeLessThan(1)
  expect(light(quiet, 20 + DEFAULTS.agentDormantMs + DEFAULTS.agentFadeMs)).toBeUndefined()

  // Ended: it fades from then. Ending an unknown one changes nothing.
  const ended = endAgent(quiet, 'a1', 30)
  expect(light(ended, 30)?.isActive).toBe(false)
  expect(light(ended, 30 + DEFAULTS.agentFadeMs)).toBeUndefined()
  expect(endAgent(quiet, 'nobody', 30)).toEqual(quiet)
  // Once faded, a sweep drops it from the model.
  expect(sweep(ended, 30 + DEFAULTS.agentFadeMs).agents).toEqual([])
})

test('the table keeps the latest calls, newest first, each with its agent, time and result', () => {
  let model = createModel()
  for (let i = 0; i < DEFAULTS.logRows + 3; i++) model = record(model, read(`t${i}`, `/p/${i}.ts`), i * 10)
  model = spawnAgent(model, 'a1', null, 'Explore', 500)
  model = record(model, { ...read('sub', '/p/s.ts'), agentId: 'a1' }, 510)
  model = finish(model, 'sub', 'error', 560)

  const log = snapshot(model, 600).log
  expect(log).toHaveLength(DEFAULTS.logRows)
  expect(log[0]).toMatchObject({ id: 'sub', agent: 'Explore', durationMs: 50, result: 'error', lane: 'Files', label: 's.ts' })
  expect(log[1]).toMatchObject({ id: `t${DEFAULTS.logRows + 2}`, agent: null, durationMs: null, result: null })
})

test('an activity that never finishes stops glowing once it is stale, without a verdict', () => {
  const started = record(createModel(), read('t1'), 0)

  const early = sweep(started, DEFAULTS.staleMs - 1)
  expect(filesNode(early, DEFAULTS.staleMs - 1)?.isRunning).toBe(true)

  const swept = sweep(started, DEFAULTS.staleMs)
  expect(filesNode(swept, DEFAULTS.staleMs)).toMatchObject({
    isRunning: false,
    lastResult: null,
    lastDurationMs: null,
  })
  // A late finish for it, which can still arrive, changes nothing.
  expect(finish(swept, 't1', 'ok', DEFAULTS.staleMs + 5)).toEqual(swept)
})

test('the model survives a round trip through JSON, so it can live in $.state', () => {
  let model = record(createModel({ maxNodes: 2 }), read('t1', '/p/a.ts'), 0)
  model = spawnAgent(model, 'a1', null, 'Explore', 1)
  model = record(model, { ...read('t2', '/p/b.ts'), agentId: 'a1' }, 2)
  model = finish(model, 't1', 'error', 3)
  model = endAgent(model, 'a1', 4)

  const copy = JSON.parse(JSON.stringify(model))
  expect(copy).toEqual(model)
  expect(snapshot(copy, 5)).toEqual(snapshot(model, 5))
})

test('finishing an activity that is not running changes nothing', () => {
  const model = record(createModel(), read('t1'), 1000)

  expect(finish(model, 'never-started', 'ok', 2000)).toEqual(model)
})

test("a subagent's table rows keep its name after its label has faded and it is dropped", () => {
  let model = spawnAgent(createModel(), 'agent-123456789', null, 'Explore', 0)
  model = record(model, { ...read('t1'), agentId: 'agent-123456789' }, 1)
  model = finish(model, 't1', 'ok', 2)
  model = sweep(endAgent(model, 'agent-123456789', 3), 3 + DEFAULTS.agentFadeMs)
  expect(model.agents).toEqual([])
  expect(snapshot(model, 3 + DEFAULTS.agentFadeMs).log[0]?.agent).toBe('Explore')
})

test('a late finish for a subagent already dropped brings no label back', () => {
  let model = record(createModel(), { ...read('t1'), agentId: 'a1' }, 0)
  model = { ...model, agents: [] }
  expect(snapshot(finish(model, 't1', 'ok', 10), 10).agents).toEqual([])
})

test('a call still running in a subagent keeps its label lit after the Agent call returned', () => {
  let model = spawnAgent(createModel(), 'a1', null, 'Explore', 0)
  model = record(model, { ...read('t1'), agentId: 'a1' }, 1)
  // A background subagent: its Agent call returns at once.
  model = endAgent(model, 'a1', 2)
  expect(snapshot(model, 2 + DEFAULTS.agentDormantMs * 3).agents[0]).toMatchObject({ isActive: true, opacity: 1 })
})

test("a call's start seen twice still makes one row", () => {
  let model = record(createModel(), read('t1'), 0)
  model = record(model, read('t1'), 1)
  expect(snapshot(model, 2).log.map(row => row.id)).toEqual(['t1'])
})

test('a very long subagent name is cut short', () => {
  const model = spawnAgent(createModel(), 'a1', null, 'x'.repeat(80), 0)
  const label = snapshot(model, 1).agents[0]?.label ?? ''
  expect(Array.from(label).length).toBe(24)
  expect(label.endsWith('…')).toBe(true)
})

test('a hook run touches its Node but never takes a row of the call table', () => {
  const model = record(record(createModel(), read(), 1000), hookRun(), 1100)
  expect(snapshot(model, 1100).log.map(row => row.lane)).toEqual(['Files'])
  expect(snapshot(finish(model, 'h1', 'ok', 1200), 1200).hubs[0]?.lanes.find(l => l.lane === 'Hooks')?.nodes[0]?.lastDurationMs).toBe(100)
})

const hookRun = (): Activity => ({ id: 'h1', agentId: null, lane: 'Hooks', key: 'Stop', label: 'Stop', hover: 'Stop' })

test('hookHeat tints the Hooks Nodes it names, and no other Node', () => {
  const model = record(record(createModel(), hookRun(), 1000), read(), 1000)
  const view = snapshot(model, 1000, { Stop: 0.8, '/p/a.ts': 1 })
  const nodes = (lane: string) => view.hubs[0]?.lanes.find(one => one.lane === lane)?.nodes
  expect(nodes('Hooks')?.[0]?.heat).toBe(0.8)
  expect(nodes('Files')?.[0]?.heat).toBeUndefined()
})

test("setHover changes one Node's hover text and leaves a missing Node alone", () => {
  const model = record(createModel(), hookRun(), 1000)
  const changed = setHover(model, 'Hooks', 'Stop', '3 runs')
  expect(snapshot(changed, 1000).hubs[0]?.lanes.find(l => l.lane === 'Hooks')?.nodes[0]?.hover).toBe('3 runs')
  expect(setHover(model, 'Hooks', 'Nope', 'x')).toEqual(model)
})

test('a hook run touches its Node but never takes a row of the call table', () => {
  const model = record(record(createModel(), read(), 1000), hookRun(), 1100)
  expect(snapshot(model, 1100).log.map(row => row.lane)).toEqual(['Files'])
  const done = finish(model, 'h1', 'ok', 1200)
  expect(snapshot(done, 1200).hubs[0]?.lanes.find(l => l.lane === 'Hooks')?.nodes[0]?.lastDurationMs).toBe(100)
})

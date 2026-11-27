import { expect, test } from 'claude-code/testing'

import type { Activity } from './activity'
import {
  DEFAULTS,
  createModel,
  endHub,
  finish,
  record,
  snapshot,
  spawnHub,
  sweep,
} from './model'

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

test('a subagent that appears gets its own Hub under main, and Hub order never shuffles', () => {
  let model = record(createModel(), read('t1'), 0)
  model = record(model, { ...read('t2', '/p/b.ts'), agentId: 'a1' }, 10)
  model = record(model, read('t3', '/p/c.ts'), 20)

  const hubs = snapshot(model, 30).hubs
  expect(hubs.map(hub => [hub.id, hub.parent])).toEqual([
    ['main', null],
    ['a1', 'main'],
  ])
})

test('a spawned subagent hangs off the Hub that spawned it, and keeps that parent', () => {
  let model = record(createModel(), read('t1'), 0)
  model = spawnHub(model, 'a1', 'main', 5)
  model = spawnHub(model, 'a2', 'a1', 6)
  model = record(model, { ...read('t2', '/p/b.ts'), agentId: 'a2' }, 10)

  expect(snapshot(model, 20).hubs.map(hub => [hub.id, hub.parent])).toEqual([
    ['main', null],
    ['a1', 'main'],
    ['a2', 'a1'],
  ])
})

test('an ended subagent Hub fades out and is then dropped; an active one stays solid', () => {
  const spawned = spawnHub(record(createModel(), read('t1'), 0), 'a1', 'main', 5)
  const opacityAt = (model: Parameters<typeof snapshot>[0], now: number) =>
    snapshot(model, now).hubs.find(hub => hub.id === 'a1')?.opacity

  expect(opacityAt(spawned, 1_000_000)).toBe(1)

  const ended = endHub(spawned, 'a1', 100)
  expect(opacityAt(ended, 100)).toBe(1)
  const halfway = opacityAt(ended, 100 + DEFAULTS.hubFadeMs / 2) ?? -1
  expect(halfway).toBeGreaterThan(0)
  expect(halfway).toBeLessThan(1)
  expect(opacityAt(ended, 100 + DEFAULTS.hubFadeMs)).toBeUndefined()
  // The main Hub never fades, and ending an unknown Hub changes nothing.
  expect(snapshot(ended, 1e9).hubs.map(hub => hub.id)).toEqual(['main'])
  expect(endHub(spawned, 'nobody', 100)).toEqual(spawned)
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
  model = spawnHub(model, 'a1', 'main', 1)
  model = record(model, { ...read('t2', '/p/b.ts'), agentId: 'a1' }, 2)
  model = finish(model, 't1', 'error', 3)
  model = endHub(model, 'a1', 4)

  const copy = JSON.parse(JSON.stringify(model))
  expect(copy).toEqual(model)
  expect(snapshot(copy, 5)).toEqual(snapshot(model, 5))
})

test('finishing an activity that is not running changes nothing', () => {
  const model = record(createModel(), read('t1'), 1000)

  expect(finish(model, 'never-started', 'ok', 2000)).toEqual(model)
})

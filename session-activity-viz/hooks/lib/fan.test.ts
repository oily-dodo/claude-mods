import { expect, test } from 'claude-code/testing'

import { fanTarget, holdFan } from './fan'
import type { FanTuning } from './fan'
import { EVEN_WIDTHS, GEOMETRY, anglesOf, layout } from './layout'
import type { Layout } from './layout'
import { LANES } from './model'
import type { HubView, NodeView, Snapshot } from './model'

const FAN: FanTuning = { strength: 0.6, minWidth: 22, power: 0.75, deadZone: 3 }

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0)
const lanes = (counts: number[]) => counts.map(count => ({ nodes: Array.from({ length: count }), merged: 0 }))

test('an idle Hub keeps the even fan', () => {
  expect(fanTarget(lanes(LANES.map(() => 0)), FAN)).toEqual([...EVEN_WIDTHS])
})

test('a busy Lane widens and quiet ones close up, never under minWidth, always the whole circle', () => {
  // Files and Shell busy, the rest quiet.
  const counts = LANES.map(lane => (lane === 'Files' ? 40 : lane === 'Shell' ? 20 : 0))
  const widths = fanTarget(lanes(counts), FAN)
  const files = widths[LANES.indexOf('Files')] ?? 0
  const shell = widths[LANES.indexOf('Shell')] ?? 0
  const quiet = widths[LANES.indexOf('MCP')] ?? 0

  expect(Math.abs(sum(widths) - 360) < 1e-9).toBe(true)
  expect(files > shell && shell > 40 && quiet < 40).toBe(true)
  expect(Math.min(...widths) >= FAN.minWidth - 1e-9).toBe(true)
  // Twice as busy is less than twice the extra room (power under 1).
  expect(files - quiet < 2 * (shell - quiet)).toBe(true)
})

test('the even fan points every Lane at its usual angle; an uneven one keeps them near it', () => {
  const even = anglesOf(EVEN_WIDTHS)
  even.forEach((angle, index) => expect(Math.abs(angle - (-90 + index * 40)) < 1e-9).toBe(true))

  const counts = LANES.map(lane => (lane === 'Files' ? 40 : 0))
  const angles = anglesOf(fanTarget(lanes(counts), FAN))
  // Each Lane stays within a slice of home.
  angles.forEach((angle, index) => {
    const home = -90 + index * 40
    const off = ((((angle - home) % 360) + 540) % 360) - 180
    expect(Math.abs(off) < 40).toBe(true)
  })
})

test('widths follow their target once it is past the dead zone, and hold inside it', () => {
  const target = fanTarget(lanes(LANES.map(lane => (lane === 'Files' ? 40 : 0))), FAN)
  // First seen: the target.
  expect(holdFan(undefined, target, FAN)).toEqual(target)
  // Far from the even fan: followed, whole (the drawing slides it).
  expect(holdFan([...EVEN_WIDTHS], target, FAN)).toEqual(target)
  // A change inside the dead zone is not followed.
  const nudged = target.map((width, i) => (i === 0 ? width + 1 : i === 1 ? width - 1 : width))
  expect(holdFan(target, nudged, FAN)).toEqual(target)
  // Lanes changed in number: start again from the target.
  expect(holdFan([180, 180], target, FAN)).toEqual(target)
})

// ---- The layout with a fan and a stagger ------------------------------------------

const nodeView = (key: string): NodeView =>
  ({
    key,
    label: key,
    hover: key,
    count: 1,
    lastDurationMs: null,
    lastResult: null,
    isRunning: false,
    brightness: 1,
  }) as unknown as NodeView

const hubWithFiles = (count: number): HubView =>
  ({
    id: 'main',
    parent: null,
    opacity: 1,
    lanes: LANES.map(lane => ({
      lane,
      nodes: lane === 'Files' ? Array.from({ length: count }, (_, i) => nodeView(`f${i}`)) : [],
      merged: 0,
    })),
  }) as unknown as HubView

const filesOf = (drawn: Layout) => drawn.hubs[0]?.lanes.find(lane => lane.lane === 'Files')
const farthest = (lane: ReturnType<typeof filesOf>): number =>
  Math.max(...(lane?.nodes ?? []).map(node => Math.hypot(node.x, node.y)))

test('a wider slice fits more Nodes in a row, so a busy Lane reaches less far out', () => {
  const view = hubWithFiles(30)
  const even = filesOf(layout({ hubs: [view] } as unknown as Snapshot))
  const widths = fanTarget(view.lanes, FAN)
  const wide = filesOf(layout({ hubs: [view] } as unknown as Snapshot, new Map([['main', widths]])))

  expect(farthest(wide) < farthest(even)).toBe(true)
  expect(wide?.angle).not.toBe(even?.angle)
})

test('scatter pushes Nodes out along their strand by their key, the same each time, and never onto a neighbour', () => {
  const was = GEOMETRY.scatter
  try {
    GEOMETRY.scatter = 2.5
    const view = hubWithFiles(20)
    const once = filesOf(layout({ hubs: [view] } as unknown as Snapshot))
    const again = filesOf(layout({ hubs: [view] } as unknown as Snapshot))
    expect(again?.nodes.map(node => [node.x, node.y])).toEqual(once?.nodes.map(node => [node.x, node.y]))

    // Distances from the Hub are all over, not a few rows, and every pair of
    // Nodes is still kept clear.
    const nodes = once?.nodes ?? []
    expect(new Set(nodes.map(node => Math.round(Math.hypot(node.x, node.y)))).size > 15).toBe(true)
    for (const a of nodes) {
      for (const b of nodes) {
        if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y) >= GEOMETRY.clearance * GEOMETRY.pitch - 1e-6).toBe(true)
      }
    }

    // A Lane's lone first Node is not at the first row's distance for every
    // Lane: each lands where its own key puts it.
    const lone = (key: string) => {
      const hub = { ...hubWithFiles(0), lanes: hubWithFiles(0).lanes.map(lane => (lane.lane === 'Agents' ? { ...lane, nodes: [nodeView(key)] } : lane)) }
      const agents = layout({ hubs: [hub] } as unknown as Snapshot).hubs[0]?.lanes.find(lane => lane.lane === 'Agents')
      const node = agents?.nodes[0]
      return node === undefined ? NaN : Math.round(Math.hypot(node.x, node.y))
    }
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(lone)).size > 3).toBe(true)
    // An appended Node never moves the ones before it.
    const more = filesOf(layout({ hubs: [hubWithFiles(21)] } as unknown as Snapshot))
    expect(more?.nodes.slice(0, 20).map(node => [node.x, node.y])).toEqual(nodes.map(node => [node.x, node.y]))
  } finally {
    GEOMETRY.scatter = was
  }
})

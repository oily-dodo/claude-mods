import { expect, test } from 'claude-code/testing'

import { GEOMETRY, layout } from './layout'
import type { Layout, Point } from './layout'
import { LANES } from './model'
import type { HubView, NodeView, Snapshot } from './model'
import type { Lane } from './types'

// Fixtures: a Snapshot built by hand, the way model.snapshot() would shape it.
const nodeView = (key: string): NodeView => ({
  key,
  label: key,
  hover: key,
  count: 1,
  isRunning: false,
  lastResult: 'ok',
  lastDurationMs: 5,
  brightness: 0.5,
})

const hubView = (
  id: string,
  parent: string | null = null,
  nodes: Partial<Record<Lane, string[]>> = {},
  merged: Partial<Record<Lane, number>> = {},
): HubView => ({
  id,
  parent,
  opacity: 1,
  lanes: LANES.map(lane => ({
    lane,
    merged: merged[lane] ?? 0,
    nodes: (nodes[lane] ?? []).map(nodeView),
  })),
})

const snap = (...hubs: HubView[]): Snapshot => ({ hubs, agents: [], log: [] })

const distance = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y)

// How many degrees `to` lies from the direction `angle`, as seen from `from`.
const degreesOff = (from: Point, to: Point, angle: number) => {
  const toward = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI
  const off = (((toward - angle + 540) % 360) + 360) % 360 - 180
  return Math.abs(off)
}

const laneOf = (drawn: Layout, lane: Lane, hubIndex = 0) =>
  drawn.hubs[hubIndex]?.lanes.find(one => one.lane === lane)

const anglesOf = (drawn: Layout) =>
  drawn.hubs[0]?.lanes.map(lane => [lane.lane, lane.angle])

test('the main Hub sits at the origin and each Lane has its own fixed angle, whatever it holds', () => {
  const empty = layout(snap(hubView('main')))
  const busy = layout(
    snap(hubView('main', null, { Files: ['a', 'b', 'c'], Web: ['x'], Shell: ['ls'] })),
  )

  expect(empty.hubs[0]).toMatchObject({ id: 'main', x: 0, y: 0 })
  expect(empty.hubs[0]?.lanes.map(lane => lane.lane)).toEqual([...LANES])
  expect(new Set(empty.hubs[0]?.lanes.map(lane => lane.angle)).size).toBe(LANES.length)
  expect(anglesOf(busy)).toEqual(anglesOf(empty))
})

test("a Lane's Nodes stay inside its slice of the circle, farther out in the order added, with their data", () => {
  const keys = Array.from({ length: 30 }, (_, n) => `f${n}`)
  const drawn = layout(snap(hubView('main', null, { Files: keys })))
  const files = laneOf(drawn, 'Files')
  const hub = drawn.hubs[0]
  if (files === undefined || hub === undefined) throw new Error('no Files Lane drawn')

  expect(files.nodes.map(node => node.key)).toEqual(keys)
  expect(files.nodes[0]).toMatchObject({ label: 'f0', hover: 'f0', brightness: 0.5 })
  for (const node of files.nodes) {
    expect(degreesOff(hub, node, files.angle)).toBeLessThan(360 / LANES.length / 2)
  }
  // Out along the Lane's own direction, each Node is no nearer than the last.
  const radians = (files.angle * Math.PI) / 180
  const reach = files.nodes.map(
    node => (node.x - hub.x) * Math.cos(radians) + (node.y - hub.y) * Math.sin(radians),
  )
  reach.forEach((away, n) => {
    expect(away).toBeGreaterThanOrEqual((reach[n - 1] ?? 0) - 1e-9)
  })
  expect(reach[0]).toBeGreaterThan(hub.r)
})

test('a "+N more" marker sits one row past the last Node, on the Lane axis, only when Nodes were merged', () => {
  const drawn = layout(
    snap(hubView('main', null, { Files: ['a', 'b', 'c', 'd', 'e'] }, { Files: 4, Shell: 3 })),
  )
  const hub = drawn.hubs[0]
  const files = laneOf(drawn, 'Files')
  const shell = laneOf(drawn, 'Shell')
  if (hub === undefined || files?.mergedAt == null || shell?.mergedAt == null) {
    throw new Error('expected a marker on Files and on Shell')
  }

  expect(laneOf(drawn, 'Web')?.mergedAt).toBeNull()

  const radians = (files.angle * Math.PI) / 180
  const reachOf = (point: Point) =>
    (point.x - hub.x) * Math.cos(radians) + (point.y - hub.y) * Math.sin(radians)
  expect(degreesOff(hub, files.mergedAt, files.angle)).toBeLessThan(1e-6)
  for (const node of files.nodes) {
    expect(reachOf(files.mergedAt)).toBeGreaterThan(reachOf(node))
  }
  // A Lane with no Nodes left still gets its marker, at the first row.
  expect(distance(hub, shell.mergedAt)).toBeGreaterThan(hub.r)
})

// Every circle the Viz draws for these Hubs: Hubs, Nodes and "+N more" markers.
const circlesOf = (drawn: Layout) =>
  drawn.hubs.flatMap(hub => [
    { name: `hub ${hub.id}`, x: hub.x, y: hub.y, r: hub.r },
    ...hub.lanes.flatMap(lane => [
      ...lane.nodes.map(node => ({
        name: `${hub.id}/${lane.lane}/${node.key}`,
        x: node.x,
        y: node.y,
        r: node.r,
      })),
      ...(lane.mergedAt
        ? [{ name: `${hub.id}/${lane.lane}/more`, ...lane.mergedAt }]
        : []),
    ]),
  ])

// The names of every pair of circles that touch or overlap.
const overlaps = (drawn: Layout) => {
  const circles = circlesOf(drawn)
  const touching: string[] = []
  circles.forEach((one, n) => {
    for (const other of circles.slice(n + 1)) {
      if (distance(one, other) < one.r + other.r) {
        touching.push(`${one.name} / ${other.name}`)
      }
    }
  })
  return touching
}

const crowded = (): Snapshot =>
  snap(
    hubView(
      'main',
      null,
      {
        Files: Array.from({ length: 60 }, (_, n) => `f${n}`),
        Shell: Array.from({ length: 40 }, (_, n) => `s${n}`),
        Web: Array.from({ length: 25 }, (_, n) => `w${n}`),
        Hooks: Array.from({ length: 9 }, (_, n) => `h${n}`),
        MCP: ['m1', 'm2', 'm3'],
        Model: ['opus'],
      },
      { Files: 12, Web: 1, Skills: 5 },
    ),
  )

test('with a crowded Hub, no two circles touch', () => {
  expect(overlaps(layout(crowded()))).toEqual([])
})

test('adding Nodes never moves the ones already drawn', () => {
  const before = layout(
    snap(hubView('main', null, { Files: ['a', 'b', 'c'], Web: ['x'] })),
  )
  const after = layout(
    snap(
      hubView('main', null, {
        Files: ['a', 'b', 'c', 'd', 'e', 'f'],
        Web: ['x', 'y'],
        Shell: ['ls'],
        Hooks: ['PreToolUse'],
      }),
    ),
  )

  for (const lane of before.hubs[0]?.lanes ?? []) {
    const later = laneOf(after, lane.lane)
    expect(later?.nodes.slice(0, lane.nodes.length)).toEqual(lane.nodes)
  }
})

test('the same Snapshot always gives the same drawing, with only finite numbers', () => {
  const once = layout(crowded())
  const again = layout(crowded())

  expect(again).toEqual(once)
  expect(JSON.parse(JSON.stringify(once))).toEqual(once)
  for (const circle of circlesOf(once)) {
    expect(Number.isFinite(circle.x) && Number.isFinite(circle.y)).toBe(true)
  }
})

const hubOf = (drawn: Layout, id: string) => drawn.hubs.find(hub => hub.id === id)

test("a subagent's Hub is smaller and sits straight below its parent, past everything its parent draws", () => {
  const drawn = layout(
    snap(
      hubView('main', null, { Agents: ['a1'], Files: ['x'] }),
      hubView('a1', 'main', { Files: ['y', 'z'], Web: ['example.com'] }),
    ),
  )
  const main = hubOf(drawn, 'main')
  const child = hubOf(drawn, 'a1')
  if (main === undefined || child === undefined) throw new Error('expected main and a1')

  expect(child.r).toBeLessThan(main.r)
  expect(child.lanes).toHaveLength(LANES.length)
  expect(child.parent).toBe('main')
  // Below, not beside: the drawing grows taller, not wider.
  expect(Math.abs(child.x - main.x)).toBeLessThan(1e-9)
  for (const node of main.lanes.flatMap(lane => lane.nodes)) {
    expect(child.y - child.r).toBeGreaterThan(node.y + node.r)
  }
  // Agents is the Lane pointing most nearly down.
  const agents = laneOf(drawn, 'Agents')
  const down = (angle: number): number => Math.sin((angle * Math.PI) / 180)
  expect(main.lanes.every(lane => down(lane.angle) <= down(agents?.angle ?? 0) + 1e-9)).toBe(true)
})

test('with subagents, siblings and a grandchild included, no two circles touch', () => {
  const busy = (prefix: string, count: number) => ({
    Files: Array.from({ length: count }, (_, n) => `${prefix}f${n}`),
    Shell: Array.from({ length: count }, (_, n) => `${prefix}s${n}`),
    Web: [`${prefix}w`],
    Agents: [`${prefix}spawned`],
  })
  const drawn = layout(
    snap(
      hubView('main', null, busy('m', 30), { Files: 3 }),
      hubView('a1', 'main', busy('a', 20)),
      hubView('a2', 'main', busy('b', 12)),
      hubView('a3', 'a1', busy('c', 8)),
      hubView('a4', 'main', busy('d', 3)),
    ),
  )

  expect(drawn.hubs.map(hub => hub.id).sort()).toEqual(['a1', 'a2', 'a3', 'a4', 'main'])
  expect(overlaps(drawn)).toEqual([])
})

test('sibling subagents sit side by side under their parent while they fit its width, else one below another', () => {
  const twoUnder = (files: number) =>
    layout(
      snap(
        hubView('main', null, { Agents: ['a1', 'a2'], Files: Array.from({ length: files }, (_, n) => `f${n}`) }),
        hubView('a1', 'main', { Files: ['x'] }),
        hubView('a2', 'main', { Files: ['y'] }),
      ),
    )
  const widthOf = (drawn: Layout) => drawn.bounds.maxX - drawn.bounds.minX
  const mainAlone = (files: number) =>
    layout(snap(hubView('main', null, { Agents: ['a1', 'a2'], Files: Array.from({ length: files }, (_, n) => `f${n}`) })))

  // A quiet parent is too narrow for two: the second goes below the first.
  const narrow = twoUnder(0)
  const [n1, n2] = ['a1', 'a2'].map(id => hubOf(narrow, id))
  expect(n1?.x).toBe(n2?.x)
  expect((n2?.y ?? 0) > (n1?.y ?? 0)).toBe(true)

  // A busy, wide parent fits both in one row, centred under it.
  const wide = twoUnder(120)
  const main = hubOf(wide, 'main')
  const [w1, w2] = ['a1', 'a2'].map(id => hubOf(wide, id))
  if (main === undefined || w1 === undefined || w2 === undefined) throw new Error('missing Hubs')
  expect(w1.y).toBe(w2.y)
  expect(w1.x < main.x && w2.x > main.x).toBe(true)
  expect(Math.abs(w1.x - main.x + (w2.x - main.x))).toBeLessThan(1e-9)

  // Either way the subagents stay inside the width the parent draws, with
  // its outer ring: nothing is scaled down to make room for them.
  for (const [drawn, files] of [[narrow, 0], [wide, 120]] as const) {
    const parent = hubOf(drawn, 'main')
    if (parent === undefined) throw new Error('no main Hub')
    const farthest = Math.max(0, ...parent.lanes.flatMap(lane => lane.nodes.map(node => distance(parent, node) + node.r)))
    const ring = Math.max(farthest + parent.r * GEOMETRY.ringRoom, parent.r * GEOMETRY.ringReach)
    for (const hub of drawn.hubs.filter(one => one.id !== 'main')) {
      expect(Math.abs(hub.x - parent.x) + hub.r).toBeLessThan(ring)
    }
    expect(widthOf(drawn)).toBeLessThan(widthOf(mainAlone(files)) + 2 * parent.r * GEOMETRY.ringReach)
    expect(overlaps(drawn)).toEqual([])
  }
})

test("a subagent Hub does not move when its parent touches one more file", () => {
  const withFiles = (count: number) =>
    layout(
      snap(
        hubView('main', null, {
          Agents: ['a1'],
          Files: Array.from({ length: count }, (_, n) => `f${n}`),
        }),
        hubView('a1', 'main', { Files: ['x'] }),
      ),
    )

  const before = hubOf(withFiles(4), 'a1')
  const after = hubOf(withFiles(5), 'a1')
  expect(before).toBeDefined()
  expect(after).toMatchObject({ x: before?.x, y: before?.y })
})

test('odd parentage (a missing parent, a Hub its own parent, a loop, no main) still draws every Hub without overlap', () => {
  const odd = layout(
    snap(
      hubView('main', null, { Files: ['m'] }),
      hubView('ghost-child', 'ghost', { Files: ['g'] }),
      hubView('self', 'self', { Files: ['s'] }),
      hubView('loop-a', 'loop-b', { Files: ['la'] }),
      hubView('loop-b', 'loop-a', { Files: ['lb'] }),
      hubView('under-loop', 'loop-a', { Files: ['u'] }),
    ),
  )
  expect(odd.hubs.map(hub => hub.id).sort()).toEqual([
    'ghost-child',
    'loop-a',
    'loop-b',
    'main',
    'self',
    'under-loop',
  ])
  expect(hubOf(odd, 'main')).toMatchObject({ x: 0, y: 0 })
  expect(overlaps(odd)).toEqual([])
  // The parent a Hub reports is always a Hub that is drawn (so its Strand can
  // be), or null, whatever the Snapshot claimed.
  const drawnIds = new Set(odd.hubs.map(hub => hub.id))
  for (const hub of odd.hubs) {
    expect(hub.parent === null || drawnIds.has(hub.parent)).toBe(true)
    expect(hub.parent).not.toBe(hub.id)
  }

  // With no main Hub at all, the Hubs that have no parent stand side by side.
  const headless = layout(
    snap(
      hubView('a1', 'gone', { Files: ['x', 'y'] }),
      hubView('a2', 'gone', { Files: ['z'] }),
    ),
  )
  expect(headless.hubs.map(hub => hub.id)).toEqual(['a1', 'a2'])
  expect(overlaps(headless)).toEqual([])
})

test("each Lane's Strand ends on its axis at the farthest thing it carries; an empty Lane keeps a short one", () => {
  const drawn = layout(
    snap(
      hubView('main', null, { Files: ['a', 'b', 'c', 'd', 'e', 'f'], Shell: ['ls'] }, { Shell: 2 }),
    ),
  )
  const hub = drawn.hubs[0]
  if (hub === undefined) throw new Error('no main Hub')

  for (const lane of hub.lanes) {
    const radians = (lane.angle * Math.PI) / 180
    const reachOf = (point: Point) =>
      (point.x - hub.x) * Math.cos(radians) + (point.y - hub.y) * Math.sin(radians)

    expect(degreesOff(hub, lane.end, lane.angle)).toBeLessThan(1e-6)
    expect(reachOf(lane.end)).toBeGreaterThan(hub.r)
    for (const node of lane.nodes) {
      expect(reachOf(lane.end)).toBeGreaterThanOrEqual(reachOf(node) - 1e-9)
    }
    if (lane.mergedAt) expect(lane.end).toEqual({ x: lane.mergedAt.x, y: lane.mergedAt.y })
  }
  // A Lane with one Node has a shorter Strand than one with six.
  const lengthOf = (name: Lane) => {
    const lane = laneOf(drawn, name)
    return lane ? distance(hub, lane.end) : 0
  }
  expect(lengthOf('Files')).toBeGreaterThan(lengthOf('Model'))
})

test('bounds hold every circle, Strand end and Lane name, tightly; an empty Snapshot has an empty box', () => {
  expect(layout(snap()).bounds).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 })

  // A lone Hub: the Model Strand points straight up and is 70 long; its name
  // sits 0.9 Hub radii past that, with 1.3 Hub radii of room for the text.
  // That is as far as anything reaches in that direction.
  const lone = layout(snap(hubView('main'))).bounds
  expect(Math.abs(lone.minY + (70 + 28 * 0.9 + 28 * 1.3))).toBeLessThan(1e-9)
  expect(lone.maxY).toBeGreaterThan(0)
  expect(lone.minX).toBeLessThan(0)
  expect(lone.maxX).toBeGreaterThan(0)

  const tree = layout(
    snap(
      hubView('main', null, { Agents: ['a1', 'a2'], Files: ['f1', 'f2', 'f3'] }, { Files: 2 }),
      hubView('a1', 'main', { Web: ['w1', 'w2'], Shell: ['ls'] }),
      hubView('a2', 'main', { Files: ['x'] }),
    ),
  )
  for (const circle of circlesOf(tree)) {
    expect(circle.x - circle.r).toBeGreaterThanOrEqual(tree.bounds.minX - 1e-9)
    expect(circle.x + circle.r).toBeLessThanOrEqual(tree.bounds.maxX + 1e-9)
    expect(circle.y - circle.r).toBeGreaterThanOrEqual(tree.bounds.minY - 1e-9)
    expect(circle.y + circle.r).toBeLessThanOrEqual(tree.bounds.maxY + 1e-9)
  }
  for (const hub of tree.hubs) {
    for (const lane of hub.lanes) {
      expect(lane.end.x).toBeGreaterThanOrEqual(tree.bounds.minX - 1e-9)
      expect(lane.end.x).toBeLessThanOrEqual(tree.bounds.maxX + 1e-9)
      expect(lane.end.y).toBeGreaterThanOrEqual(tree.bounds.minY - 1e-9)
      expect(lane.end.y).toBeLessThanOrEqual(tree.bounds.maxY + 1e-9)
      const room = hub.r * 1.3
      expect(lane.labelAt.x - room).toBeGreaterThanOrEqual(tree.bounds.minX - 1e-9)
      expect(lane.labelAt.x + room).toBeLessThanOrEqual(tree.bounds.maxX + 1e-9)
      expect(lane.labelAt.y - room).toBeGreaterThanOrEqual(tree.bounds.minY - 1e-9)
      expect(lane.labelAt.y + room).toBeLessThanOrEqual(tree.bounds.maxY + 1e-9)
    }
  }
})

test("a Lane's name sits past its Strand's end, farther out still when Nodes hang their labels there", () => {
  const drawn = layout(snap(hubView('main', null, { MCP: ['ccd_turn'] })))
  const lanes = drawn.hubs[0]!.lanes
  const distance = (p: { x: number; y: number }) => Math.hypot(p.x, p.y)
  const mcp = lanes.find(lane => lane.lane === 'MCP')!
  const web = lanes.find(lane => lane.lane === 'Web')!

  // Both Strands end at the first row; only MCP has a Node there.
  expect(Math.abs(distance(mcp.end) - distance(web.end))).toBeLessThan(1e-9)
  expect(Math.abs(distance(web.labelAt) - (70 + 28 * 0.9))).toBeLessThan(1e-9)
  expect(Math.abs(distance(mcp.labelAt) - (70 + 28 * 0.9 + 9 * 3))).toBeLessThan(1e-9)
})

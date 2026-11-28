import { expect, test } from 'claude-code/testing'

import type { Layout, PlacedHub, PlacedNode } from './layout'
import { applyPivot, holdPivot, pivotTarget } from './pivot'
import type { PivotTuning } from './pivot'

const TUNE: PivotTuning = { hubWeight: 4, maxShift: 0.35, deadZone: 0.4 }

// A Hub at (hx, hy) of radius 28 with Nodes at the given places. Only what the
// pivot reads is filled in.
function hubWith(points: [number, number][], hx = 0, hy = 0): PlacedHub {
  const nodes = points.map(([x, y], i) => ({ key: `n${i}`, x, y, r: 9 }) as unknown as PlacedNode)
  return {
    id: 'main',
    x: hx,
    y: hy,
    r: 28,
    lanes: [{ lane: 'Files', angle: 0, nodes, merged: 0, mergedAt: null, end: { x: 0, y: 0 }, labelAt: { x: 0, y: 0 } }],
  } as unknown as PlacedHub
}

test('the Hub is pulled away from where its Nodes crowd, weighing as much as hubWeight Nodes', () => {
  // Four Nodes 100 out to the north-east: the centroid with the Hub (weight 4)
  // is half-way to them, so the target is that far the opposite way.
  const target = pivotTarget(hubWith([[70, -70], [70, -70], [70, -70], [70, -70]]), { ...TUNE, maxShift: 1 })
  expect(Math.round(target.x)).toBe(-35)
  expect(Math.round(target.y)).toBe(35)
})

test('a balanced Hub, or one with no Nodes, stays in the middle', () => {
  const balanced = pivotTarget(hubWith([[100, 0], [-100, 0], [0, 100], [0, -100]]), TUNE)
  expect(Math.hypot(balanced.x, balanced.y) < 1e-9).toBe(true)
  expect(pivotTarget(hubWith([]), TUNE)).toEqual({ x: 0, y: 0 })
})

test('the slide is capped at maxShift of the farthest Node', () => {
  const target = pivotTarget(hubWith(Array.from({ length: 40 }, () => [200, 0] as [number, number])), TUNE)
  expect(Math.round(Math.hypot(target.x, target.y))).toBe(70) // 0.35 × 200
  expect(target.x < 0).toBe(true)
})

test('a Hub seen for the first time starts where it should be', () => {
  expect(holdPivot(undefined, { x: -30, y: 10 }, 28, TUNE)).toEqual({ x: -30, y: 10 })
})

test('a small pull is ignored; a bigger one moves the Hub to its target, which the drawing slides', () => {
  const rest = { x: 0, y: 0 }
  // 10 units is inside the dead zone (0.4 × 28 = 11.2): it stays put.
  expect(holdPivot(rest, { x: -10, y: 0 }, 28, TUNE)).toBe(rest)
  // 40 units is past it: straight to the target.
  expect(holdPivot(rest, { x: -40, y: 20 }, 28, TUNE)).toEqual({ x: -40, y: 20 })
})

test('applyPivot moves a Hub and all its Nodes together, and keeps the ring where the Hub was', () => {
  const drawn: Layout = { hubs: [hubWith([[100, 0]], 5, 5)], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } }
  const moved = applyPivot(drawn, new Map([['main', { x: -20, y: 10 }]])).hubs[0]
  expect(moved?.x).toBe(-15)
  expect(moved?.y).toBe(15)
  expect(moved?.ring).toEqual({ x: 5, y: 5 })
  expect(moved?.lanes[0]?.nodes[0]).toEqual(expect.objectContaining({ x: 80, y: 10 }))

  // No pivot, or none to speak of: the Hub is left as it was, ring and all.
  expect(applyPivot(drawn, new Map()).hubs[0]).toBe(drawn.hubs[0])
  expect(applyPivot(drawn, new Map([['main', { x: 0, y: 0 }]])).hubs[0]).toBe(drawn.hubs[0])
})

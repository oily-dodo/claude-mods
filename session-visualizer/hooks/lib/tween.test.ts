import { expect, test } from 'claude-code/testing'

import { layout } from './layout'
import { LANES } from './model'
import type { HubView, NodeView, Snapshot } from './model'
import { buildSvg } from './svg'
import { createMotion, easeAt, valueAt } from './tween'
import type { Tween } from './tween'

const TUNE = { durMs: 400, minMove: 0.5 }

test('the curve starts at 0, ends at 1, never runs backward, and is past halfway at half time', () => {
  expect(easeAt(0)).toBe(0)
  expect(easeAt(1)).toBe(1)
  expect(easeAt(-1)).toBe(0)
  expect(easeAt(2)).toBe(1)
  let last = 0
  for (let share = 0.05; share <= 1; share += 0.05) {
    const now = easeAt(share)
    expect(now >= last).toBe(true)
    last = now
  }
  expect(easeAt(0.5) > 0.5).toBe(true)
})

test('a thing seen for the first time is drawn in place, with no slide', () => {
  const motion = createMotion(new Map(), 1_000, TUNE)
  expect(motion.animate('a', [10, 20])).toBe(null)
  expect(motion.tweens.get('a')?.to).toEqual([10, 20])
})

test('a thing that moved slides from where it was, and a later frame carries the slide on mid-way', () => {
  const first = createMotion(new Map(), 0, TUNE)
  first.animate('a', [0, 0])

  const second = createMotion(first.tweens, 1_000, TUNE)
  expect(second.animate('a', [100, 0])).toEqual({ from: [0, 0], delay: 0, dur: 400 })

  // 100 ms on, same target: the same slide, already 100 ms under way.
  const third = createMotion(second.tweens, 1_100, TUNE)
  expect(third.animate('a', [100, 0])).toEqual({ from: [0, 0], delay: -100, dur: 400 })

  // Once it has landed, nothing more is drawn for it.
  const fourth = createMotion(third.tweens, 1_500, TUNE)
  expect(fourth.animate('a', [100, 0])).toBe(null)
})

test('a new target mid-slide starts from wherever the thing is then, not from where it began', () => {
  const was = new Map<string, Tween>([['a', { from: [0, 0], to: [100, 0], start: 0, dur: 400 }]])
  const motion = createMotion(was, 200, TUNE)
  const anim = motion.animate('a', [100, 100])
  const there = valueAt({ from: [0, 0], to: [100, 0], start: 0, dur: 400 }, 200)
  expect(anim).toEqual({ from: there, delay: 0, dur: 400 })
  expect((there[0] ?? 0) > 50 && (there[0] ?? 0) < 100).toBe(true)
})

test('a move under minMove is not slid, and things not drawn again are forgotten', () => {
  const first = createMotion(new Map(), 0, TUNE)
  first.animate('a', [0, 0])
  first.animate('b', [0, 0])
  const second = createMotion(first.tweens, 1_000, TUNE)
  expect(second.animate('a', [0.3, 0])).toBe(null)
  expect([...second.tweens.keys()]).toEqual(['a'])
})

// ---- In the SVG -------------------------------------------------------------------

const nodeView = (key: string): NodeView =>
  ({ key, label: key, hover: key, count: 1, lastDurationMs: null, lastResult: null, isRunning: false, brightness: 1 }) as unknown as NodeView
const hubOf = (files: number): HubView =>
  ({
    id: 'main',
    parent: null,
    opacity: 1,
    lanes: LANES.map(lane => ({
      lane,
      nodes: lane === 'Files' ? Array.from({ length: files }, (_, i) => nodeView(`f${i}`)) : [],
      merged: 0,
    })),
  }) as unknown as HubView
const draw = (files: number) => layout({ hubs: [hubOf(files)] } as unknown as Snapshot)

test('a frame after the drawing changed slides what moved, zooms the view, and the one after a slide has landed draws it still', () => {
  const first = createMotion(new Map(), 0, TUNE)
  const before = buildSvg(draw(3), [], undefined, { motion: first })
  expect(before.ok && !before.svg.includes('animation:m')).toBe(true)

  // Many more Nodes: the ring grows, the view widens.
  const second = createMotion(first.tweens, 1_000, TUNE)
  const after = buildSvg(draw(40), [], undefined, { motion: second })
  if (!after.ok) throw new Error('too big')
  expect(after.svg).toContain('<animate attributeName="viewBox"')
  expect(after.svg).toContain('<animate attributeName="d"')
  // The backdrop reaches past any view it zooms through, so it still hides
  // the drawings stacked under this one.
  expect(after.svg).toContain('<rect x="-1e5"')
  expect(after.svg).toContain('class="pn"')

  const settled = buildSvg(draw(40), [], undefined, { motion: createMotion(second.tweens, 5_000, TUNE) })
  if (!settled.ok) throw new Error('too big')
  expect(settled.svg).not.toContain('<animate attributeName')
  expect(settled.svg).not.toContain('animation:m')
})

test('with no motion given, nothing slides and the frame does not fade in', () => {
  const svg = buildSvg(draw(10), [])
  if (!svg.ok) throw new Error('too big')
  expect(svg.svg).not.toContain('<animate attributeName')
  expect(svg.svg).not.toContain('animation:in')
  const faded = buildSvg(draw(10), [], undefined, { fadeInMs: 150 })
  expect(faded.ok && faded.svg.includes('svg{animation:in 150ms}')).toBe(true)
})

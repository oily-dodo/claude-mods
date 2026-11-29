import { expect, test } from 'claude-code/testing'

import { layout } from './layout'
import type { Layout } from './layout'
import { LANES } from './model'
import type { HubView, NodeView, Snapshot } from './model'
import { applyPivot, pivotTarget } from './pivot'
import type { PlayingPulse } from './pulses'
import {
  LIGHT_PALETTE,
  PALETTE,
  SVG_LIMIT,
  VIEW,
  agentRow,
  anchorOf,
  buildPulseSvg,
  buildSvg,
  chooseNames,
  placeAgents,
  floorRing,
  footOf,
  nameBox,
  nodeRadius,
  place,
  ringCentre,
  ringRadius,
  routeOf,
  themeStyle,
  viewBounds,
} from './svg'
import type { Lane } from './types'

// Fixtures: a Snapshot built by hand, as in layout.test.ts.
const nodeView = (key: string, extra: Partial<NodeView> = {}): NodeView => ({
  key,
  label: key,
  hover: key,
  count: 1,
  isRunning: false,
  lastResult: 'ok',
  lastDurationMs: 5,
  brightness: 0.5,
  ...extra,
})

const hubView = (
  id: string,
  parent: string | null = null,
  nodes: Partial<Record<Lane, NodeView[]>> = {},
  opacity = 1,
): HubView => ({
  id,
  parent,
  opacity,
  lanes: LANES.map(lane => ({ lane, merged: 0, nodes: nodes[lane] ?? [] })),
})

const draw = (...hubs: HubView[]): Layout => layout({ hubs } as Snapshot)

// The SVG text, failing the test if the builder refused.
const svgOf = (drawn: Layout, frame: PlayingPulse[] = []): string => {
  const built = buildSvg(drawn, frame)
  if (!built.ok) throw new Error(`refused: ${built.chars} > ${built.limit}`)
  return built.svg
}

test('with a fill, the drawing takes that share of the width, centred, and the SVG asks for a height in proportion', () => {
  const drawn = draw(hubView('main', null, { Files: [nodeView('a.ts')] }))
  const built = buildSvg(drawn, [], PALETTE, { fill: 0.6 })
  if (!built.ok) throw new Error('refused')

  const box = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/.exec(built.svg)
  const size = /<svg [^>]*width="([\d.]+)" height="([\d.]+)"/.exec(built.svg)
  if (box === null || size === null) throw new Error(`no viewBox or size in ${built.svg.slice(0, 200)}`)
  const [minX, , width, height] = box.slice(1).map(Number) as [number, number, number, number]
  const [pixelWidth, pixelHeight] = size.slice(1).map(Number) as [number, number]

  // The drawing (the ring, with no margin at the sides) is 60% of the box,
  // with equal room left and right.
  const bounds = viewBounds(drawn)
  const drawnWidth = bounds.maxX - bounds.minX
  expect(Math.abs(drawnWidth / width - 0.6)).toBeLessThan(0.01)
  expect(Math.abs(bounds.minX - minX - (minX + width - bounds.maxX))).toBeLessThan(0.2)
  // A height is named, in the viewBox's proportions, so no surface falls back
  // to its 150 px default.
  expect(Math.abs(pixelHeight / pixelWidth - height / width)).toBeLessThan(0.001)

  // A bigger drawing keeps the same share: it is scaled down, not cropped.
  const many = Array.from({ length: 60 }, (_, i) => nodeView(`f${i}.ts`))
  const bigger = draw(hubView('main', null, { Files: many, Shell: many }))
  const grown = buildSvg(bigger, [], PALETTE, { fill: 0.6 })
  if (!grown.ok) throw new Error('refused')
  const grownWidth = Number(/viewBox="-?[\d.]+ -?[\d.]+ ([\d.]+)/.exec(grown.svg)![1])
  expect(grownWidth).toBeGreaterThan(width)
  const grownBounds = viewBounds(bigger)
  expect(Math.abs((grownBounds.maxX - grownBounds.minX) / grownWidth - 0.6)).toBeLessThan(0.01)
})

test('the SVG is one valid element whose viewBox holds the whole layout, with every Lane named', () => {
  const drawn = draw(hubView('main'))
  const svg = svgOf(drawn)

  expect(svg.startsWith('<svg ')).toBe(true)
  expect(svg.endsWith('</svg>')).toBe(true)
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"')

  const box = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)
  if (box === null) throw new Error('no viewBox')
  const [minX, minY, width, height] = box.slice(1).map(Number) as [number, number, number, number]
  // The box holds everything as drawn: tilted, lifted, Lane names included.
  const seen = viewBounds(drawn)
  // (At the sides it is the ring itself, with no room left over.)
  expect(minX).toBeLessThan(seen.minX + 0.1)
  expect(minY).toBeLessThan(seen.minY)
  expect(minX + width).toBeGreaterThan(seen.maxX - 0.1)
  expect(minY + height).toBeGreaterThan(seen.maxY)

  for (const lane of LANES) expect(svg).toContain(`>${lane}</text>`)
  expect(svg.split('<line ').length - 1).toBe(LANES.length)
  expect(svg.length).toBeLessThan(SVG_LIMIT)
})

test('each Node has a label and a hover <title> of count, last time and result; all text is escaped; a running Node glows', () => {
  const hostile = nodeView('k', {
    label: '<script>alert("x")</script>&',
    hover: `it's "a" <b>bold</b>\u0001 file`,
    count: 3,
    lastResult: 'error',
    lastDurationMs: 450,
  })
  const quiet = nodeView('q', { label: 'quiet.ts', hover: '/p/quiet.ts', lastResult: 'ok' })
  const busy = nodeView('r', {
    label: 'running.ts',
    hover: '/p/running.ts',
    isRunning: true,
    lastResult: null,
    lastDurationMs: null,
  })
  const long = nodeView('l', { label: 'x'.repeat(100), hover: 'x'.repeat(100) })
  const svg = svgOf(draw(hubView('main', null, { Files: [hostile, quiet, busy, long] })))

  // Nothing from a label can become markup.
  expect(svg).not.toContain('<script')
  expect(svg).not.toContain('<b>')
  expect(svg).not.toContain('\u0001')
  expect(svg).toContain('&lt;script&gt;')
  expect(svg).toContain('&quot;a&quot;')
  expect(svg).toContain('it&apos;s')

  // Hover text: what it is, how often, how long the last took, how it went.
  expect(svg).toMatch(/<title>[^<]*3 times[^<]*450 ms[^<]*failed[^<]*<\/title>/)
  expect(svg).toMatch(/<title>[^<]*quiet\.ts[^<]*ok[^<]*<\/title>/)
  expect(svg).toMatch(/<title>[^<]*running[^<]*<\/title>/)
  // A long name is cut for the drawing, but whole in the hover text.
  expect(svg).toContain(`>${'x'.repeat(100)}`)
  expect(svg).not.toContain(`${'x'.repeat(100)}</text>`)

  // Only the running Node glows.
  expect(svg.split('class="glow"').length - 1).toBe(1)
})

const tenth = (value: number) => Math.round(value * 10) / 10

test('2.5D: the floor tilts, the front is drawn larger than the back, and nearer spheres cover farther ones', () => {
  // Straight ahead on the floor: depth only changes the scale, never the side.
  const front = place({ x: 0, y: 200 })
  const back = place({ x: 0, y: -200 })
  expect(front.scale).toBeGreaterThan(1)
  expect(back.scale).toBeLessThan(1)
  expect(Math.abs(front.y - 200 * VIEW.squash * front.scale)).toBeLessThan(1e-9)
  // Lifting raises a point on screen by its lift, at its own scale.
  expect(Math.abs(place({ x: 0, y: 0 }, 10).y + 10)).toBeLessThan(1e-9)

  // Model points straight back, Hooks toward the front: drawn in that order.
  const svg = svgOf(
    draw(hubView('main', null, { Hooks: [nodeView('front')], Model: [nodeView('back')] })),
  )
  expect(svg.indexOf('<title>back')).toBeLessThan(svg.indexOf('<title>front'))
})

test('names in view: running first, then the most used, at most VIEW.labelled, and never two that overlap', () => {
  // A crowded Lane, where neighbours' names would collide.
  const crowd = Array.from({ length: VIEW.labelled + 6 }, (_, i) =>
    nodeView(`file-${i}.ts`, { count: i + 1 }),
  )
  const running = nodeView('busy.ts', { count: 1, isRunning: true })
  const drawn = draw(hubView('main', null, { Files: [...crowd, running] }))
  const hub = drawn.hubs[0]!
  const chosen = chooseNames(hub)
  const byKey = new Map(hub.lanes.flatMap(lane => lane.nodes).map(node => [node.key, node]))

  expect(chosen.size <= VIEW.labelled).toBe(true)
  expect(chosen.size > 0).toBe(true)
  // The running Node is tried first, so it is named although it is the least used.
  expect(chosen.has('busy.ts')).toBe(true)
  // No two chosen names overlap.
  const boxes = [...chosen].map(key => nameBox(byKey.get(key)!, hub))
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i]!, boxes[j]!]
      expect(a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2).toBe(false)
    }
  }

  // The drawing marks exactly the chosen ones, and keeps every name for hover.
  const svg = svgOf(drawn)
  expect(svg.split('class="n h"').length - 1).toBe(chosen.size)
  for (const node of crowd) expect(svg).toContain(`>${node.key}</text>`)

  // Spread over different Lanes, nothing collides: the most used are named.
  const spread = draw(
    hubView('main', null, {
      Files: [nodeView('a.ts', { count: 9 })],
      Shell: [nodeView('git', { count: 5 })],
      Web: [nodeView('example.org', { count: 1 })],
    }),
  )
  expect([...chooseNames(spread.hubs[0]!)].sort()).toEqual(['a.ts', 'example.org', 'git'])
})

test('subagent labels sit in a row held under the Agents badge: showing them never resizes the drawing', () => {
  const drawn = draw(hubView('main', null, { Files: [nodeView('a.ts')] }))
  const agents = [
    { id: 'a1', label: 'Explore', isActive: true, opacity: 1 },
    { id: 'a2', label: 'general-purpose', isActive: false, opacity: 0.4 },
  ]
  const none = buildSvg(drawn, [], PALETTE, { fill: 0.95 })
  const some = buildSvg(drawn, [], PALETTE, { fill: 0.95, agents })
  if (!none.ok || !some.ok) throw new Error('refused')
  expect(some.aspect).toBe(none.aspect)
  expect(some.svg.match(/viewBox="[^"]*"/)?.[0]).toBe(none.svg.match(/viewBox="[^"]*"/)?.[0])

  // A working one glows; a dormant one is faded and does not.
  expect(some.svg).toContain('<title>Explore: working</title>')
  expect(some.svg).toContain('<g class="a c4" opacity="0.4" text-anchor="middle"><title>general-purpose: done or dormant</title>')
  expect(some.svg.split('class="gl"').length - 1).toBe(1)
  expect(none.svg).not.toContain('<g class="a ')

  // Each label hangs below the badge, inside the held row, apart from the rest.
  const hub = drawn.hubs[0]!
  const row = agentRow(hub)!
  const placed = placeAgents(hub, agents)
  expect(row.y).toBeGreaterThan(row.badge.y2)
  for (const one of placed) expect(Math.abs(one.x - row.x) + one.width / 2).toBeLessThanOrEqual(row.width / 2 + 1e-9)
  expect(placed[0]!.x + placed[0]!.width / 2).toBeLessThan(placed[1]!.x - placed[1]!.width / 2)

  // More than fit are counted on a last "+N" label instead.
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, label: `general-purpose-${i}`, isActive: true, opacity: 1 }))
  const crowded = placeAgents(hub, many)
  expect(crowded.length).toBeLessThan(many.length)
  expect(crowded[crowded.length - 1]).toMatchObject({ agent: null, text: `+${many.length - crowded.length + 1}` })
})

test('each Lane has its own colour, and a Node is drawn larger the more it was used', () => {
  const svg = svgOf(
    draw(hubView('main', null, { Files: [nodeView('once.ts', { count: 1 })], Shell: [nodeView('git', { count: 40 })] })),
  )
  for (const lane of LANES) expect(svg).toContain(PALETTE.lanes[lane])
  // The light palette rides along, for the app's light mode only; every themed
  // colour is drawn through a custom property, so the mode picks it.
  const [darkPart, lightPart = ''] = svg.split('@media (prefers-color-scheme:light)')
  expect(darkPart).toContain(`--bg:${PALETTE.background};`)
  expect(lightPart).toContain(`--bg:${LIGHT_PALETTE.background};`)
  for (const lane of LANES) expect(lightPart).toContain(LIGHT_PALETTE.lanes[lane])
  expect(svg).not.toMatch(/(fill|stroke|stop-color)="#(?!fff")/)

  const hub = draw(hubView('main', null, { Files: [nodeView('x')] })).hubs[0]!
  const base = hub.lanes.find(lane => lane.lane === 'Files')!.nodes[0]!
  expect(nodeRadius({ ...base, count: 1 })).toBeLessThan(nodeRadius({ ...base, count: 10 }))
  expect(Math.abs(nodeRadius({ ...base, count: VIEW.sizeTouches }) - base.r * VIEW.largest)).toBeLessThan(1e-9)
  // Past full size it grows no more.
  expect(nodeRadius({ ...base, count: 1_000 })).toBe(nodeRadius({ ...base, count: VIEW.sizeTouches }))
})

test('every Node hangs by a thread from its spoke, and a row of Nodes is threaded together', () => {
  const nodes = Array.from({ length: 10 }, (_, i) => nodeView(`a${i}`))
  const drawn = draw(hubView('main', null, { Files: nodes }))
  const hub = drawn.hubs[0]!
  const svg = svgOf(drawn)
  // The Nodes' thread (the web rings are a fainter thread of their own).
  const tethers = /<path d="([^"]*)" fill="none" class="th" stroke-width="[\d.]+" stroke-opacity="\.65"/
  const thread = tethers.exec(svg)?.[1] ?? ''

  // Each Node's thread starts at the Node, as drawn floating over the floor.
  for (const node of hub.lanes.find(lane => lane.lane === 'Files')!.nodes) {
    const at = place(node, node.r * VIEW.nodeLift)
    expect(thread).toContain(`M${Math.round(at.x)} ${Math.round(at.y)}L`)
  }
  // Ten tethers, plus a thread along each row that holds more than one Node.
  const moves = thread.split('M').length - 1
  expect(moves > 10).toBe(true)
  // An empty Hub has its web rings, but no Node thread.
  const empty = svgOf(draw(hubView('main')))
  expect(tethers.test(empty)).toBe(false)
  expect(empty).toContain('stroke-opacity=".3"')
})

test('the outer ring is traced in the same perspective as the badges, so each badge sits on it', () => {
  const drawn = draw(hubView('main', null, { Files: [nodeView('a')] }))
  const hub = drawn.hubs[0]!
  const radius = ringRadius(hub)
  // Traced finely enough, the ring passes through each badge's place.
  const ring = floorRing(hub, radius, 360 * 4)
  for (const lane of hub.lanes) {
    const at = place(anchorOf(hub, lane, radius))
    const nearest = Math.min(...ring.map(p => Math.hypot(p.x - at.x, p.y - at.y)))
    expect(nearest).toBeLessThan(1)
  }
})

test('the Lane badges sit evenly on one outer ring, clear of every Node, each in its Lane colour', () => {
  const crowd = Array.from({ length: 30 }, (_, i) => nodeView(`f${i}`))
  const drawn = draw(hubView('main', null, { Files: crowd, Shell: [nodeView('git')] }))
  const hub = drawn.hubs[0]!
  const radius = ringRadius(hub)

  for (const lane of hub.lanes) {
    const at = anchorOf(hub, lane)
    expect(Math.abs(Math.hypot(at.x - hub.x, at.y - hub.y) - radius)).toBeLessThan(1e-9)
    for (const node of lane.nodes) expect(Math.hypot(node.x - hub.x, node.y - hub.y) < radius).toBe(true)
  }
  const svg = svgOf(drawn)
  for (const [i, lane] of LANES.entries()) {
    expect(svg).toContain(`<g class="b c${i}">`)
    expect(svg).toContain(`--l${i}:${PALETTE.lanes[lane]};`)
    expect(svg).toContain(`>${lane}</text></g>`)
  }
})

test('a crowded Hub casts shadows only under its named and running Nodes', () => {
  const shadowsIn = (svg: string) => (/<g class="sh" opacity="\.35">(.*?)<\/g>/.exec(svg)?.[1] ?? '').split('<ellipse').length - 1
  const few = Array.from({ length: 10 }, (_, i) => nodeView(`a${i}`))
  const crowd = Array.from({ length: VIEW.crowd + 10 }, (_, i) => nodeView(`b${i}`, { count: i + 1 }))

  // The Hub's own shadow, plus one per Node while there are few.
  expect(shadowsIn(svgOf(draw(hubView('main', null, { Files: few }))))).toBe(1 + 10)
  expect(shadowsIn(svgOf(draw(hubView('main', null, { Files: crowd }))))).toBe(1 + VIEW.labelled)
})

test('a Pulse rides the Strand from the Hub to its Node and back; a negative begin continues it mid-flight', () => {
  const drawn = draw(hubView('main', null, { Files: [nodeView('a')] }))
  const hub = drawn.hubs[0]
  const files = hub?.lanes.find(lane => lane.lane === 'Files')
  const node = files?.nodes[0]
  if (hub === undefined || files === undefined || node === undefined) throw new Error('no Node drawn')
  // The route as drawn: the Hub's foot, where the Node's tether meets the
  // Files spoke, and the Node floating over the floor.
  const point = (p: { x: number; y: number }) => `${Math.round(p.x)} ${Math.round(p.y)}`
  const centre = point(place(hub))
  const foot = point(place(footOf(hub, files, node)))
  const at = point(place(node, node.r * VIEW.nodeLift))
  const { atFoot } = routeOf(hub, files, node)
  expect(atFoot > 0 && atFoot < 1).toBe(true)
  const pulse = (extra: Partial<PlayingPulse>): PlayingPulse => ({
    id: 't1',
    hub: 'main',
    lane: 'Files',
    key: 'a',
    direction: 'out',
    failed: false,
    begin: 0,
    dur: 500,
    ...extra,
  })

  const outward = svgOf(drawn, [pulse({ begin: -200 })])
  expect(outward).toContain('begin="-200ms"')
  expect(outward).toContain('dur="500ms"')
  // Out along the spoke to the foot, then up the tether: never straight across.
  expect(outward).toContain(`path="M${centre}L${foot}L${at}"`)
  // It is only visible while it travels, shown on the same SMIL clock that
  // moves it (a CSS clock beside it let it stand at the origin for a frame),
  // and it stays at its end once there.
  expect(outward).toContain('<set attributeName="opacity" to="1" begin="-200ms" dur="500ms"/>')
  expect(outward).toContain('dur="500ms" fill="freeze"/>')
  expect(outward).not.toContain('animation:p')
  // The Node lights as the Pulse reaches its tether.
  expect(outward).toContain(`style="animation:f 700ms ${Math.round(-200 + 500 * atFoot)}ms"`)

  const inward = svgOf(drawn, [pulse({ direction: 'in', begin: 400 })])
  expect(inward).toContain('begin="400ms"')
  expect(inward).toContain(`path="M${at}L${foot}L${centre}"`)
  // On the way back the Node lights as the Pulse leaves it.
  expect(inward).toContain('style="animation:f 700ms 400ms"')
  // A flash long over is not drawn; with no Pulse, no Node is lit.
  expect(svgOf(drawn, [pulse({ direction: 'in', begin: -2_000 })])).not.toContain('animation:f')
  expect(svgOf(drawn)).not.toContain('animation:f')

  // Out blue, back green; a failure comes back red. Each colour follows the
  // app's mode, so the Pulse names its gradient, not a colour.
  const failed = svgOf(drawn, [pulse({ direction: 'in', failed: true })])
  expect(failed).toMatch(/<circle r="[\d.]+" fill="url\(#sF\)"/)
  expect(inward).toMatch(/<circle r="[\d.]+" fill="url\(#sK\)"/)
  expect(inward).not.toContain('url(#sF)')
  const going = svgOf(drawn, [pulse({ direction: 'out' })])
  expect(going).toMatch(/<circle r="[\d.]+" opacity="0">/)
  for (const color of [PALETTE.pulse, PALETTE.pulseOk, PALETTE.failedPulse]) expect(inward).toContain(color)

  // A Node merged away: ride the spoke out to the Lane's badge instead. An
  // unknown Hub: nothing.
  const gone = svgOf(drawn, [pulse({ key: 'merged-away' })])
  expect(gone).toContain(`path="M${centre}L${point(place(anchorOf(hub, files)))}"`)
  expect(svgOf(drawn, [pulse({ hub: 'nobody' })])).not.toContain('<animateMotion')
})

// The most the rest of the Viz allows at once: 300 Nodes spread over every
// Lane of the main Hub, each with a very long name and hover, and 120 Pulses.
const worstCase = () => {
  const nodes: Partial<Record<Lane, NodeView[]>> = {}
  const pulses: PlayingPulse[] = []
  for (let index = 0; index < 300; index++) {
    const lane = LANES[index % LANES.length] as Lane
    const key = `node-${index}`
    nodes[lane] = [
      ...(nodes[lane] ?? []),
      nodeView(key, { label: 'L'.repeat(200), hover: 'H'.repeat(1000), isRunning: index < 20 }),
    ]
    if (pulses.length < 120) {
      pulses.push({
        id: key,
        hub: 'main',
        lane,
        key,
        direction: 'out',
        failed: false,
        begin: -123,
        dur: 500,
      })
    }
  }
  return { drawn: draw(hubView('main', null, nodes)), pulses }
}

test('the most the Viz allows at once (300 Nodes, 120 Pulses, huge labels) still fits the limit with room to spare', () => {
  const { drawn, pulses } = worstCase()
  // The drawing never holds Pulses now: they ride in layers of their own.
  const svg = svgOf(drawn)
  expect(svg.length).toBeLessThan(SVG_LIMIT * 0.9)

  // And all 120 in one Pulse layer fit with room to spare too.
  const layer = buildPulseSvg(drawn, pulses, PALETTE, { fill: 0.95 })
  expect(layer.ok && layer.svg.length < SVG_LIMIT * 0.5).toBe(true)
})

test('a Node new to the drawing is hidden until its Pulse reaches it, then fades in; a known one waits only for its glow', () => {
  const drawn = draw(hubView('main', null, { Files: [nodeView('a', { isRunning: true })] }))
  const at = (reveal: { at: number; isNew: boolean }) => {
    const built = buildSvg(drawn, [], PALETTE, { reveals: new Map([['main\u0000a', reveal]]) })
    if (!built.ok) throw new Error('too big')
    return built.svg
  }

  // New: the whole Node hidden, fading in 300 ms from the frame's start.
  expect(at({ at: 300, isNew: true })).toContain('<g class="n h" opacity="0" style="animation:r 250ms 300ms forwards">')
  // Its Pulse has not left yet: hidden, with no time to show.
  expect(at({ at: Infinity, isNew: true })).toContain('<g class="n h" opacity="0">')
  // Known: the Node is seen; only its running glow waits.
  const known = at({ at: 300, isNew: false })
  expect(known).toContain('<g class="n h">')
  expect(known).toContain('fill="url(#sG)" opacity="0" style="animation:r 250ms 300ms forwards"')

  // A new Node's tether and shadow wait with it; a known one's are drawn at once.
  const tetherWaits = /<path d="M[^"]+" fill="none" class="th" stroke-width="[\d.]+" stroke-opacity="\.65" opacity="0" style="animation:r 250ms 300ms forwards"\/>/
  expect(at({ at: 300, isNew: true })).toMatch(tetherWaits)
  expect(at({ at: 300, isNew: true })).not.toMatch(/<path d="M[^"]+" fill="none" class="th" stroke-width="[\d.]+" stroke-opacity="\.65"\/>/)
  expect(at({ at: 300, isNew: true })).toMatch(/<ellipse [^>]* opacity="0" style="animation:r 250ms 300ms forwards"\/>/)
  expect(known).not.toMatch(tetherWaits)
})

test('over the limit, the builder refuses and says by how much, rather than hand back a cut-off picture', () => {
  const { drawn } = worstCase()
  const huge = draw(
    hubView('main', null, {
      Files: Array.from({ length: 3000 }, (_, n) => nodeView(`f${n}`)),
    }),
  )
  const built = buildSvg(huge, [])

  expect(built.ok).toBe(false)
  if (built.ok) throw new Error('should have refused')
  expect(built.limit).toBe(SVG_LIMIT)
  expect(built.chars).toBeGreaterThan(SVG_LIMIT)
  expect('svg' in built).toBe(false)
  expect(drawn.hubs).toHaveLength(1)
})

test("a subagent's Hub is tied to its parent by a Strand, and fades with the subagent", () => {
  const drawn = draw(
    hubView('main', null, { Agents: [nodeView('a1')] }),
    hubView('a1', 'main', {}, 0.5),
  )
  const child = drawn.hubs.find(hub => hub.id === 'a1')
  if (child === undefined) throw new Error('no subagent Hub')
  const svg = svgOf(drawn)

  // Nine Lane Strands for each of the two Hubs, plus the one that ties them.
  expect(svg.split('<line ').length - 1).toBe(LANES.length * 2 + 1)
  // The tie runs on the floor, from the main Hub's place to the subagent's.
  const tie = place(child)
  expect(svg).toContain(`<line x1="0" y1="0" x2="${tenth(tie.x)}" y2="${tenth(tie.y)}"`)
  expect(svg).toContain('<g opacity="0.5"')
})

test('a coordinate that is not a finite number never reaches the SVG as NaN or Infinity', () => {
  const drawn = draw(hubView('main', null, { Files: [nodeView('a')] }))
  const hub = drawn.hubs[0]
  if (hub === undefined) throw new Error('no Hub')
  const broken: Layout = {
    hubs: [{ ...hub, x: NaN, r: Infinity }],
    bounds: { minX: NaN, minY: -Infinity, maxX: Infinity, maxY: NaN },
  }

  const svg = svgOf(broken, [])
  expect(svg).not.toContain('NaN')
  expect(svg).not.toContain('Infinity')
})

test('a Hub slid off the middle keeps every badge on the ring and on its spoke, and its ring shrinks', () => {
  // Twelve Files Nodes on one side: the ring must reach past them all.
  const files = Array.from({ length: 12 }, (_, i) => nodeView(`f${i}`))
  const still = draw(hubView('main', null, { Files: files }))
  const hub = still.hubs[0]
  if (hub === undefined) throw new Error('no Hub drawn')
  const target = pivotTarget(hub, { hubWeight: 4, maxShift: 0.35, deadZone: 0.4 })
  const slid = applyPivot(still, new Map([['main', target]])).hubs[0]
  if (slid === undefined) throw new Error('no Hub drawn')

  const radius = ringRadius(slid)
  expect(radius < ringRadius(hub)).toBe(true)
  const centre = ringCentre(slid)
  for (const lane of slid.lanes) {
    const badge = anchorOf(slid, lane, radius)
    // On the ring, around its own centre ...
    expect(Math.abs(Math.hypot(badge.x - centre.x, badge.y - centre.y) - radius) < 1e-6).toBe(true)
    // ... and straight out from the slid Hub at the Lane's angle.
    const angle = (Math.atan2(badge.y - slid.y, badge.x - slid.x) * 180) / Math.PI
    expect(Math.abs((((angle - lane.angle) % 360) + 540) % 360 - 180) < 1e-6).toBe(true)
  }
})

test('a Hooks Node with a heat is tinted green to red, one without is not', () => {
  const svg = (extra: Partial<NodeView>): string => svgOf(draw(hubView('main', null, { Hooks: [nodeView('Stop', extra)] })))
  expect(svg({ heat: 0 })).toContain('fill:hsl(120 ')
  expect(svg({ heat: 1 })).toContain('fill:hsl(0 ')
  expect(svg({})).not.toContain('fill:hsl(')
})

test('every drawing paints one opaque backdrop in the page canvas colour, before anything else, so drawings stacked under it do not show; a Pulse layer has none', () => {
  const { drawn, pulses } = worstCase()
  const scene = svgOf(draw(hubView('main', null, { Files: [nodeView('a.ts')] })))

  // One rect, first, with no colour of its own: its fill is the `pn` class.
  expect(scene.match(/<rect [^>]*class="pn"\/>/g)).toHaveLength(1)
  expect(scene).not.toMatch(/<rect [^>]*class="pn"[^>]*fill=/)
  expect(scene.indexOf('class="pn"')).toBeLessThan(scene.indexOf('<circle'))

  // The class fills with the palette's background, which follows the app's
  // light or dark mode. It is a muted colour, never the pure white or black of
  // the system canvas (a hard block on a themed pane), and the light one is
  // the lighter.
  expect(themeStyle()).toContain('.pn{fill:var(--bg)}')
  const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  for (const palette of [PALETTE, LIGHT_PALETTE]) {
    for (const channel of channels(palette.background)) expect(channel > 0x20 && channel < 0xf6).toBe(true)
  }
  expect(channels(LIGHT_PALETTE.background)[0]).toBeGreaterThan(channels(PALETTE.background)[0] as number)

  // Pulses ride in transparent layers over the drawings: no backdrop there.
  const layer = buildPulseSvg(drawn, pulses.slice(0, 1), PALETTE, { fill: 0.95 })
  if (!layer.ok) throw new Error('refused')
  expect(layer.svg).not.toContain('class="pn"')
})

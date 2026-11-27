import { expect, test } from 'claude-code/testing'

import { layout } from './layout'
import type { Layout } from './layout'
import { LANES } from './model'
import type { HubView, NodeView, Snapshot } from './model'
import type { PlayingPulse } from './pulses'
import { PALETTE, SVG_LIMIT, buildSvg } from './svg'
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

test('the SVG is one valid element whose viewBox holds the whole layout, with every Lane named', () => {
  const drawn = draw(hubView('main'))
  const svg = svgOf(drawn)

  expect(svg.startsWith('<svg ')).toBe(true)
  expect(svg.endsWith('</svg>')).toBe(true)
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"')

  const box = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)
  if (box === null) throw new Error('no viewBox')
  const [minX, minY, width, height] = box.slice(1).map(Number) as [number, number, number, number]
  expect(minX).toBeLessThan(drawn.bounds.minX)
  expect(minY).toBeLessThan(drawn.bounds.minY)
  expect(minX + width).toBeGreaterThan(drawn.bounds.maxX)
  expect(minY + height).toBeGreaterThan(drawn.bounds.maxY)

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

test('a Pulse rides the Strand from the Hub to its Node and back; a negative begin continues it mid-flight', () => {
  const drawn = draw(hubView('main', null, { Files: [nodeView('a')] }))
  const node = drawn.hubs[0]?.lanes.find(lane => lane.lane === 'Files')?.nodes[0]
  if (node === undefined) throw new Error('no Node drawn')
  const at = `${tenth(node.x)} ${tenth(node.y)}`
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
  expect(outward).toContain(`path="M0 0 L${at}"`)
  // It is only visible while it travels.
  expect(outward).toContain('<set attributeName="opacity" to="1" begin="-200ms" dur="500ms"/>')

  const inward = svgOf(drawn, [pulse({ direction: 'in', begin: 400 })])
  expect(inward).toContain('begin="400ms"')
  expect(inward).toContain(`path="M${at} L0 0"`)

  // A failure comes back in its own colour; nothing else does.
  expect(svgOf(drawn, [pulse({ direction: 'in', failed: true })])).toContain(PALETTE.failedPulse)
  expect(inward).not.toContain(PALETTE.failedPulse)
  expect(inward).toContain(PALETTE.pulse)

  // A Node merged away: ride the Lane's Strand instead. An unknown Hub: nothing.
  const gone = svgOf(drawn, [pulse({ key: 'merged-away' })])
  const end = drawn.hubs[0]?.lanes.find(lane => lane.lane === 'Files')?.end
  expect(gone).toContain(`path="M0 0 L${tenth(end?.x ?? NaN)} ${tenth(end?.y ?? NaN)}"`)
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
  const svg = svgOf(drawn, pulses)

  // Measured at 113,558 when this was written, so about 11% of room is left.
  expect(svg.length).toBeLessThan(SVG_LIMIT * 0.9)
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
  expect(svg).toContain(`<line x1="0" y1="0" x2="${tenth(child.x)}" y2="${tenth(child.y)}"`)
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

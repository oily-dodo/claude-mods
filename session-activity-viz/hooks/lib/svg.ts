import type { Layout, PlacedHub, PlacedNode } from './layout'
import type { PlayingPulse } from './pulses'

// The most characters the pane accepts in one SVG.
export const SVG_LIMIT = 128_000

export type Svg = { ok: true; svg: string } | { ok: false; chars: number; limit: number }

// Starting values, tuned at the prototype review.
export const PALETTE = {
  strand: '#64748b',
  hub: '#e2e8f0',
  node: '#38bdf8',
  glow: '#fde047',
  pulse: '#a5f3fc',
  failedPulse: '#f87171',
  text: '#94a3b8',
}

// Empty space kept around the drawing inside the viewBox.
const MARGIN = 24

// Numbers are rounded to a tenth to keep the SVG small, and anything that is
// not a finite number is drawn as 0 rather than breaking the picture.
const n = (value: number): number =>
  Number.isFinite(value) ? Math.round(value * 10) / 10 : 0

// Text goes into the SVG only through here. Besides the five XML characters,
// control characters that XML forbids are dropped, since one would make the
// whole SVG unreadable.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g
const esc = (text: string): string =>
  text
    .replace(FORBIDDEN, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

// Text is cut to a number of characters, counting whole characters so a cut
// can never split one in two and leave the XML invalid. A label shown beside
// a Node is cut short; the hover text is allowed more, so a long path is still
// readable, but not so much that one Node could fill the whole SVG.
const LABEL_CHARS = 24
const HOVER_CHARS = 120
const clip = (text: string, max: number): string => {
  const chars = Array.from(text)
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text
}

const RESULT_TEXT = { ok: 'ok', error: 'failed' }

// What the hover shows: what it is, how often, how long the last took, how it
// went. Never anything but what the Node already holds.
function hoverText(node: PlacedNode): string {
  const times = `${node.count} ${node.count === 1 ? 'time' : 'times'}`
  const last = node.lastDurationMs === null ? [] : [`last ${n(node.lastDurationMs)} ms`]
  const result = node.lastResult === null ? 'no result yet' : RESULT_TEXT[node.lastResult]

  return [clip(node.hover, HOVER_CHARS), ' — ', [times, ...last, result, ...(node.isRunning ? ['running now'] : [])].join(', ')].join('')
}

function drawNode(node: PlacedNode, palette: typeof PALETTE): string {
  const glow = node.isRunning
    ? `<circle class="glow" cx="${n(node.x)}" cy="${n(node.y)}" r="${n(node.r * 1.9)}" fill="${palette.glow}" opacity="0.4"/>`
    : ''

  return (
    `<g><title>${esc(hoverText(node))}</title>${glow}` +
    `<circle cx="${n(node.x)}" cy="${n(node.y)}" r="${n(node.r)}" fill="${palette.node}" fill-opacity="${n(node.brightness)}"/>` +
    // Colour, size and alignment of this text come from the Hub's <g>.
    `<text x="${n(node.x)}" y="${n(node.y + node.r * 2.3)}">${esc(clip(node.label, LABEL_CHARS))}</text></g>`
  )
}

function drawHub(hub: PlacedHub, palette: typeof PALETTE): string {
  const size = hub.r * 0.4
  const lanes = hub.lanes
    .map(lane => {
      const radians = (lane.angle * Math.PI) / 180
      const label = {
        x: lane.end.x + Math.cos(radians) * hub.r * 0.9,
        y: lane.end.y + Math.sin(radians) * hub.r * 0.9,
      }
      return (
        `<line x1="${n(hub.x)}" y1="${n(hub.y)}" x2="${n(lane.end.x)}" y2="${n(lane.end.y)}" ` +
        `stroke="${palette.strand}" stroke-width="${n(hub.r * 0.06)}"/>` +
        `<text x="${n(label.x)}" y="${n(label.y)}" font-size="${n(size)}" ` +
        `text-anchor="middle" dominant-baseline="middle" fill="${palette.text}">${esc(lane.lane)}</text>` +
        lane.nodes.map(node => drawNode(node, palette)).join('')
      )
    })
    .join('')

  return (
    `<g opacity="${n(hub.opacity)}" fill="${palette.text}" text-anchor="middle" font-size="${n(hub.r * 0.35)}">${lanes}` +
    `<circle cx="${n(hub.x)}" cy="${n(hub.y)}" r="${n(hub.r)}" fill="${palette.hub}"/></g>`
  )
}

// One Pulse: a dot that is hidden except while it travels, riding a straight
// path between the Hub's centre and the Node (or, if the Node has been merged
// away, the end of the Lane's Strand). `begin` is in whole milliseconds and may
// be negative, which is how a redraw continues a Pulse already under way.
function drawPulse(
  pulse: PlayingPulse,
  hubs: Map<string, PlacedHub>,
  palette: typeof PALETTE,
): string {
  const hub = hubs.get(pulse.hub)
  const lane = hub?.lanes.find(one => one.lane === pulse.lane)
  if (hub === undefined || lane === undefined) return ''

  const to = lane.nodes.find(node => node.key === pulse.key) ?? lane.end
  const from = `${n(hub.x)} ${n(hub.y)}`
  const far = `${n(to.x)} ${n(to.y)}`
  const path = pulse.direction === 'out' ? `M${from} L${far}` : `M${far} L${from}`
  const when = `begin="${Math.round(pulse.begin)}ms" dur="${Math.round(pulse.dur)}ms"`

  return (
    `<circle r="${n(hub.r * 0.15)}" fill="${pulse.failed ? palette.failedPulse : palette.pulse}" opacity="0">` +
    `<set attributeName="opacity" to="1" ${when}/>` +
    `<animateMotion path="${path}" ${when}/></circle>`
  )
}

export function buildSvg(
  drawn: Layout,
  frame: PlayingPulse[],
  palette: typeof PALETTE = PALETTE,
): Svg {
  const hubs = new Map(drawn.hubs.map(hub => [hub.id, hub]))
  const { minX, minY, maxX, maxY } = drawn.bounds
  const box = [
    n(minX - MARGIN),
    n(minY - MARGIN),
    n(maxX - minX + 2 * MARGIN),
    n(maxY - minY + 2 * MARGIN),
  ].join(' ')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">` +
    // A subagent's Hub is tied to its parent's by a Strand, which fades with it.
    drawn.hubs
      .map(hub => {
        const parent = hub.parent === null ? undefined : hubs.get(hub.parent)
        return parent === undefined
          ? ''
          : `<line x1="${n(parent.x)}" y1="${n(parent.y)}" x2="${n(hub.x)}" y2="${n(hub.y)}" ` +
              `stroke="${palette.strand}" stroke-width="${n(hub.r * 0.06)}" opacity="${n(hub.opacity)}"/>`
      })
      .join('') +
    drawn.hubs.map(hub => drawHub(hub, palette)).join('') +
    frame.map(pulse => drawPulse(pulse, hubs, palette)).join('') +
    '</svg>'

  return svg.length > SVG_LIMIT
    ? { ok: false, chars: svg.length, limit: SVG_LIMIT }
    : { ok: true, svg }
}

import { GEOMETRY } from './layout'
import type { Bounds, Layout, PlacedHub, PlacedLane, PlacedNode, Point } from './layout'
import { LANES } from './model'
import type { AgentView } from './model'
import type { PlayingPulse } from './pulses'
import { EASE } from './tween'
import type { Anim, Motion } from './tween'
import type { Lane } from './types'

// The most characters the pane accepts in one SVG.
export const SVG_LIMIT = 128_000

// `aspect` is the viewBox's height over its width, for a surface that must be
// told both sizes in pixels.
export type Svg =
  | { ok: true; svg: string; aspect: number }
  | { ok: false; chars: number; limit: number }

// Starting values, tuned at the prototype review. Warm, to sit in the app's
// brown theme.
export const PALETTE = {
  // Filled behind everything, so a drawing hides whatever lies beneath it.
  // The desktop showed the pane as #231914, and shifts what it is given by
  // about (-2, -1, 0), so this is drawn as the pane's own colour.
  background: '#251a14',
  // The outer ring, and the floor disc inside it.
  strand: '#a8896b',
  floor: '#4a3526',
  // The fine thread that ties each Node to its spoke and to its neighbours.
  thread: '#f1e4d3',
  hub: '#fdf4e3',
  // The lit and the shaded side of a Hub's sphere.
  hubLight: '#ffffff',
  hubDark: '#b89a76',
  // Each Lane's own colour: its Nodes, its spoke and its badge.
  lanes: {
    Model: '#fbbf24',
    Files: '#60a5fa',
    Shell: '#4ade80',
    Web: '#c084fc',
    Hooks: '#fb923c',
    MCP: '#2dd4bf',
    Agents: '#f472b6',
    Skills: '#a3e635',
    Permissions: '#e2e8f0',
  } as Record<Lane, string>,
  glow: '#fcd34d',
  // A Pulse on its way out to a Node, one coming back from it fine, and one
  // coming back from an error or a block.
  pulse: '#a5f3fc',
  pulseOk: '#86efac',
  failedPulse: '#f87171',
  shadow: '#000000',
  // Node names, and a name (and its sphere's ring) under the pointer.
  text: '#e7d8c6',
  hover: '#ffffff',
}

// The same, for the app's light mode: warm paper and darker ink. The drawing
// carries both and follows the app (see `themeStyle`). The background is the
// pane's own light colour (measured from a screenshot, the Fall theme), so the
// drawing sits in the pane without a visible card.
export const LIGHT_PALETTE: typeof PALETTE = {
  background: '#f6ead3',
  strand: '#a07f5e',
  floor: '#e2cba8',
  thread: '#5b4231',
  hub: '#f3e6cf',
  hubLight: '#ffffff',
  hubDark: '#b08d62',
  lanes: {
    Model: '#d97706',
    Files: '#2563eb',
    Shell: '#16a34a',
    Web: '#9333ea',
    Hooks: '#ea580c',
    MCP: '#0d9488',
    Agents: '#db2777',
    Skills: '#65a30d',
    Permissions: '#64748b',
  },
  glow: '#f59e0b',
  pulse: '#0284c7',
  pulseOk: '#16a34a',
  failedPulse: '#dc2626',
  shadow: '#7a5230',
  text: '#3d2a1e',
  hover: '#1c120c',
}

// How the flat layout is seen: a floor tilted toward the viewer, nearer
// things larger, Nodes and Hubs floating over their places on it. Starting
// values, tuned at the prototype review.
export const VIEW = {
  // How the floor is tilted: 1 is seen from straight above, 0 edge-on.
  squash: 0.75,
  // How much larger the front is drawn than the middle, and the back smaller.
  depth: 0.25,
  // Over this distance from the main Hub, front or back, that change happens.
  // Fixed, so nothing shifts as the drawing grows.
  depthReach: 300,
  // How high a Node floats over its place on the floor, in its own radii.
  nodeLift: 1.2,
  // How high a Hub floats, in its own radii.
  hubLift: 0.4,
  // How many of each Hub's Nodes may keep their name in view (the most used
  // first, running ones before them); a name that would overlap another is
  // left for hover. The rest show their name on hover.
  labelled: 8,
  // Past this many Nodes on one Hub, it is drawn plainer: only the named and
  // running Nodes cast a shadow, and only one Node in each row is tethered to
  // its spoke (the row's thread still links the rest). In a crowd the rest add
  // little, and each costs size in the SVG.
  crowd: 60,
  // A Node is drawn from `smallest` to `largest` times its size by how often
  // it was touched, full size at `sizeTouches` touches.
  smallest: 0.75,
  largest: 1.35,
  sizeTouches: 20,
  // An idle Node dims to this opacity at the least, so it stays a solid ball.
  minOpacity: 0.55,
  // The outer ring, where the Lane badges sit: this many Hub radii past the
  // farthest Node, and never nearer the Hub than `ringMin` Hub radii. The
  // minimum is generous on purpose: the plate starts at its full width and
  // holds the first few rows of Nodes, so the view does not zoom out again and
  // again as they arrive (it only grows once they outrun it).
  ringGap: 1.6,
  ringMin: 7,
  // Rings drawn on the floor are traced through this many points, so they
  // follow the same perspective as everything standing on it.
  ringPoints: 48,
  // Web rings: this many threads crossing every spoke, evenly spaced between
  // the Hub and the outer ring.
  webRings: 3,
}

// Empty space kept around the drawing inside the viewBox.
const MARGIN = 24

// The width, in CSS pixels, a filling SVG asks for: more than any pane has.
const PIXEL_WIDTH = 4_000

// Numbers are rounded to a tenth to keep the SVG small, and anything that is
// not a finite number is drawn as 0 rather than breaking the picture.
const n = (value: number): number =>
  Number.isFinite(value) ? Math.round(value * 10) / 10 : 0
// Thread is drawn to the whole unit: there is a lot of it, and it is fine.
const whole = (value: number): number => (Number.isFinite(value) ? Math.round(value) : 0)

// ---- Slides (see tween.ts) ------------------------------------------------------

// Asked for each thing drawn, keyed, with where it is drawn: how the frame
// slides it there, if at all. Without motion, everything is drawn in place.
type Animate = (key: string, to: readonly number[]) => Anim | null
const inPlace: Animate = () => null
const K = '\u0000'

// A slide by CSS: the element is drawn where it ends up, and `@keyframes m`
// starts it `from - to` off that.
function slide(anim: Anim | null, to: readonly number[]): string {
  if (anim === null) return ''
  const dx = n((anim.from[0] ?? 0) - (to[0] ?? 0))
  const dy = n((anim.from[1] ?? 0) - (to[1] ?? 0))
  return ` style="--x:${dx}px;--y:${dy}px;animation:m ${whole(anim.dur)}ms ${whole(anim.delay)}ms"`
}

// The same fade-in (`@keyframes o`) as a slide's timing, for what is not
// slid with its Nodes (their thread and shadows): it fades in instead.
const fade = (anim: Anim | null): string =>
  anim === null ? '' : ` style="animation:o ${whole(anim.dur)}ms ${whole(anim.delay)}ms"`

// A slide by SMIL, for an attribute CSS cannot move (a line's ends, a path).
const SPLINE = EASE.join(' ')
const tweenAttr = (name: string, anim: Anim, from: string, to: string): string =>
  `<animate attributeName="${name}" from="${from}" to="${to}" begin="${whole(anim.delay)}ms" ` +
  `dur="${whole(anim.dur)}ms" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="${SPLINE}"/>`

// Points (x, y, x, y, ...) as a path through them, closed for a ring; `every`
// starts a new one each that many numbers, for several rings in one path.
function polyline(values: readonly number[], isClosed: boolean, every = values.length): string {
  let d = ''
  for (let start = 0; start < values.length; start += Math.max(2, every)) {
    const pairs: string[] = []
    for (let i = start; i + 1 < Math.min(values.length, start + every); i += 2) {
      pairs.push(`${whole(values[i] ?? 0)} ${whole(values[i + 1] ?? 0)}`)
    }
    d += `M${pairs.join('L')}${isClosed ? 'Z' : ''}`
  }
  return d
}

// A path traced through `values`, sliding from where it was.
function drawPath(values: readonly number[], attrs: string, anim: Anim | null, isClosed: boolean, every?: number): string {
  const d = polyline(values, isClosed, every)
  const open = `<path d="${d}"${attrs}`
  return anim === null ? `${open}/>` : `${open}>${tweenAttr('d', anim, polyline(anim.from, isClosed, every), d)}</path>`
}

// A line from (x1, y1) to (x2, y2), each end sliding from where it was.
const LINE_ENDS = ['x1', 'y1', 'x2', 'y2'] as const
function drawLine(values: readonly number[], attrs: string, anim: Anim | null): string {
  const open = `<line ${LINE_ENDS.map((name, i) => `${name}="${values[i] ?? 0}"`).join(' ')}${attrs}`
  if (anim === null) return `${open}/>`
  const ends = LINE_ENDS.map((name, i) => {
    const from = anim.from[i] ?? 0
    const to = values[i] ?? 0
    return Math.abs(from - to) < 0.5 ? '' : tweenAttr(name, anim, String(n(from)), String(to))
  }).join('')
  return ends === '' ? `${open}/>` : `${open}>${ends}</line>`
}

// Where a point of the flat layout is drawn, `lift` layout units above the
// floor, and how much larger than life it is drawn there.
export type Placed = { x: number; y: number; scale: number }
export function place(point: Point, lift = 0): Placed {
  const scale = Math.min(
    1 + VIEW.depth,
    Math.max(1 - VIEW.depth, 1 + (VIEW.depth * point.y) / VIEW.depthReach),
  )
  return { x: point.x * scale, y: (point.y * VIEW.squash - lift) * scale, scale }
}

// A Node's drawn radius, before depth: larger the more it was touched.
export function nodeRadius(node: PlacedNode): number {
  const use = Math.sqrt(Math.min(Math.max(node.count, 0), VIEW.sizeTouches) / VIEW.sizeTouches)
  return node.r * (VIEW.smallest + (VIEW.largest - VIEW.smallest) * use)
}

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
const HOVER_CHARS = 100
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

// ---- The outer ring and the Lane badges on it ------------------------------

// The unit direction a Lane points in, on the floor.
const along = (lane: PlacedLane): Point => {
  const radians = (lane.angle * Math.PI) / 180
  return { x: Math.cos(radians), y: Math.sin(radians) }
}

// The centre of a Hub's outer ring: the Hub's own place, unless it has slid
// off it (see pivot.ts).
export const ringCentre = (hub: PlacedHub): Point => hub.ring ?? hub

// The outer ring's radius on the floor: clear of the farthest Node, so every
// badge sits outside them all, and the same for every Lane. Measured from the
// ring's centre, so a Hub slid toward its quiet side lets the ring shrink.
export function ringRadius(hub: PlacedHub): number {
  const centre = ringCentre(hub)
  const farthest = Math.max(
    0,
    ...hub.lanes.flatMap(lane =>
      lane.nodes.map(node => Math.hypot(node.x - centre.x, node.y - centre.y) + node.r * VIEW.largest),
    ),
  )
  const off = Math.hypot(hub.x - centre.x, hub.y - centre.y)
  return Math.max(hub.r * VIEW.ringMin, off + hub.r * VIEW.ringMin * 0.5, farthest + hub.r * VIEW.ringGap, hub.ringHold ?? 0)
}

// A ring of `radius` around the ring's centre, on the floor, as drawn: traced
// through points so it bends with the perspective, and passes exactly through
// the badges (or the spokes) that sit on it.
export function floorRing(hub: PlacedHub, radius: number, points = VIEW.ringPoints): Placed[] {
  const centre = ringCentre(hub)
  return Array.from({ length: points }, (_, i) => {
    const angle = (i / points) * 2 * Math.PI
    return place({ x: centre.x + Math.cos(angle) * radius, y: centre.y + Math.sin(angle) * radius })
  })
}

// Where a Lane's badge sits on the floor: where its spoke, from the Hub at
// the Lane's angle, meets the outer ring. With the Hub in the ring's centre
// that is `radius` out; slid off it, near Lanes are shorter and far ones longer.
export function anchorOf(hub: PlacedHub, lane: PlacedLane, radius = ringRadius(hub)): Point {
  const way = along(lane)
  const centre = ringCentre(hub)
  const ox = hub.x - centre.x
  const oy = hub.y - centre.y
  const toward = ox * way.x + oy * way.y
  const out = -toward + Math.sqrt(Math.max(0, toward * toward - (ox * ox + oy * oy) + radius * radius))
  return { x: hub.x + way.x * out, y: hub.y + way.y * out }
}

// The ring's left and right edge as drawn.
function ringSpan(hub: PlacedHub, radius: number): { minX: number; maxX: number } {
  const xs = floorRing(hub, radius).map(point => point.x)
  return { minX: Math.min(...xs), maxX: Math.max(...xs) }
}

const badgeFont = (hub: PlacedHub, scale: number): number => hub.r * 0.3 * scale
// Uppercase with letter spacing is wider than plain text.
const BADGE_CHAR = 0.72

// ---- Names that do not collide ----------------------------------------------

export type Box = { x1: number; y1: number; x2: number; y2: number }
const overlaps = (a: Box, b: Box): boolean =>
  a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2

// Text is about this wide per character, as a share of its font size.
const CHAR_WIDTH = 0.56
const textBox = (x: number, baseline: number, text: string, size: number): Box => {
  const half = (Array.from(text).length * size * CHAR_WIDTH) / 2
  return { x1: x - half, x2: x + half, y1: baseline - size * 0.8, y2: baseline + size * 0.2 }
}

const nodeFont = (hub: PlacedHub): number => hub.r * 0.35

// Where a Node's name sits as drawn, and the room it takes.
export function nameBox(node: PlacedNode, hub: PlacedHub): Box {
  const at = place(node, node.r * VIEW.nodeLift)
  const r = nodeRadius(node) * at.scale
  return textBox(at.x, at.y + r + nodeFont(hub), clip(node.label, LABEL_CHARS), nodeFont(hub))
}

// A Lane badge as drawn: its centre, size and font.
function badgeOf(hub: PlacedHub, lane: PlacedLane, radius: number) {
  const at = place(anchorOf(hub, lane, radius))
  const size = badgeFont(hub, at.scale)
  const width = lane.lane.length * size * BADGE_CHAR + size * 1.6
  const height = size * 1.9
  // A badge never reaches past the ring's left or right edge, so the view can
  // be the ring's width and the ring still fill the pane: one that would is
  // slid in until its outer end meets the ring.
  const span = ringSpan(hub, radius)
  const middle = (span.minX + span.maxX) / 2
  const reach = Math.max(0, (span.maxX - span.minX) / 2 - width / 2)
  const slid = { ...at, x: middle + Math.max(-reach, Math.min(reach, at.x - middle)) }
  return {
    at: slid,
    size,
    box: { x1: slid.x - width / 2, x2: slid.x + width / 2, y1: slid.y - height / 2, y2: slid.y + height / 2 },
  }
}

// Which of a Hub's Nodes keep their name in view: running ones first, then
// the most used, up to `VIEW.labelled`, each only if its name overlaps no
// Lane badge and no name already chosen.
export function chooseNames(hub: PlacedHub): Set<string> {
  const radius = ringRadius(hub)
  const taken = hub.lanes.map(lane => badgeOf(hub, lane, radius).box)
  const chosen = new Set<string>()
  const order = hub.lanes
    .flatMap(lane => lane.nodes)
    .sort((a, b) => Number(b.isRunning) - Number(a.isRunning) || b.count - a.count)
  for (const node of order) {
    if (chosen.size >= VIEW.labelled) break
    const box = nameBox(node, hub)
    if (taken.some(other => overlaps(box, other))) continue
    taken.push(box)
    chosen.add(node.key)
  }

  return chosen
}

// ---- Subagents ----------------------------------------------------------------

// Each subagent is a label in a row under the Agents badge, tied to it by a
// strand: glowing while it works, fading once it is done or dormant. Its calls
// are drawn on the Hub's own Lanes like any other.
const AGENT_ROW_LABELS = 30
const agentLabelWidth = (text: string, size: number): number => Array.from(text).length * size * 0.6 + size * 1.8

// Where the row sits under the Agents badge, and its room (held whether or not
// any subagent is shown). Null for a Hub with no Agents Lane.
export function agentRow(hub: PlacedHub): { x: number; y: number; width: number; height: number; size: number; badge: Box } | null {
  const lane = hub.lanes.find(one => one.lane === 'Agents')
  if (lane === undefined || hub.parent !== null) return null
  const badge = badgeOf(hub, lane, ringRadius(hub))
  const size = badge.size * 0.95
  const height = size * 1.9
  // The row stays within the ring's left and right edge, like the badges, so
  // it never makes the view wider than the ring (the ring is the drawing's
  // width, and fills the pane).
  const span = ringSpan(hub, ringRadius(hub))
  const width = Math.min(size * AGENT_ROW_LABELS, span.maxX - span.minX)
  const reach = (span.maxX - span.minX) / 2 - width / 2
  const middle = (span.minX + span.maxX) / 2
  const x = middle + Math.max(-reach, Math.min(reach, badge.at.x - middle))
  return { x, y: badge.box.y2 + size * 2.4 + height / 2, width, height, size, badge: badge.box }
}

// The labels as placed, left to right, centred under the badge; those past the
// row's room are counted on a last "+N" label instead.
export function placeAgents(hub: PlacedHub, agents: readonly AgentView[]): { agent: AgentView | null; text: string; x: number; width: number }[] {
  const row = agentRow(hub)
  if (row === null || agents.length === 0) return []
  const gap = row.size * 0.8
  const items: { agent: AgentView | null; text: string; width: number }[] = []
  let used = 0
  for (const [i, agent] of agents.entries()) {
    const width = agentLabelWidth(agent.label, row.size)
    const left = agents.length - i - 1
    const more = left > 0 ? agentLabelWidth(`+${left}`, row.size) + gap : 0
    if (used + width + more > row.width && i > 0) {
      const rest = agents.length - i
      items.push({ agent: null, text: `+${rest}`, width: agentLabelWidth(`+${rest}`, row.size) })
      break
    }
    items.push({ agent, text: agent.label, width })
    used += width + gap
  }
  const total = items.reduce((sum, item) => sum + item.width, 0) + gap * (items.length - 1)
  let x = row.x - total / 2
  return items.map(item => {
    const placed = { ...item, x: x + item.width / 2 }
    x += item.width + gap
    return placed
  })
}

function drawAgents(hub: PlacedHub, agents: readonly AgentView[]): string {
  const row = agentRow(hub)
  if (row === null) return ''
  const top = row.y - row.height / 2
  const from = [n((row.badge.x1 + row.badge.x2) / 2), n(row.badge.y2)]
  const strokeWidth = n(hub.r * 0.04)
  return placeAgents(hub, agents)
    .map(({ agent, text, x, width }) => {
      const isActive = agent?.isActive === true
      const opacity = agent === null ? 1 : agent.opacity
      const state = agent === null ? 'more subagents' : isActive ? 'working' : 'done or dormant'
      return (
        `<g class="a c${LANES.indexOf('Agents')}" opacity="${n(opacity)}" text-anchor="middle">` +
        `<title>${esc(text)}: ${state}</title>` +
        `<line x1="${from[0]}" y1="${from[1]}" x2="${n(x)}" y2="${n(top)}" stroke="currentColor" stroke-width="${strokeWidth}" stroke-opacity=".6"/>` +
        (isActive
          ? `<ellipse class="gl" cx="${n(x)}" cy="${n(row.y)}" rx="${n(width * 0.8)}" ry="${n(row.height * 1.5)}" fill="url(#sB)"/>`
          : '') +
        `<rect x="${n(x - width / 2)}" y="${n(top)}" width="${n(width)}" height="${n(row.height)}" rx="${n(row.height / 2)}" ` +
        `class="bg" stroke="currentColor" stroke-width="${n(row.size * 0.12)}"${isActive ? '' : ' stroke-opacity=".5"'}/>` +
        `<text x="${n(x)}" y="${n(row.y + row.size * 0.35)}" font-size="${n(row.size)}" fill="currentColor">${esc(text)}</text></g>`
      )
    })
    .join('')
}

// ---- Bounds -------------------------------------------------------------------

// The box around everything as drawn: the layout's own bounds are for the
// flat floor, before it is tilted and things are lifted off it.
export function viewBounds(drawn: Layout): Bounds {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const include = (x: number, y: number, rx: number, ry = rx): void => {
    box.minX = Math.min(box.minX, x - rx)
    box.maxX = Math.max(box.maxX, x + rx)
    box.minY = Math.min(box.minY, y - ry)
    box.maxY = Math.max(box.maxY, y + ry)
  }
  for (const hub of drawn.hubs) {
    const top = place(hub, hub.r * VIEW.hubLift)
    include(top.x, top.y, hub.r * top.scale)
    // The row for subagents' labels is always held, so the drawing keeps its
    // size as they come and go (and its Pulse layers, which share these
    // bounds, still line up).
    const row = agentRow(hub)
    if (row !== null) include(row.x, row.y, row.width / 2, row.height / 2)
    const radius = ringRadius(hub)
    for (const point of floorRing(hub, radius)) include(point.x, point.y, 0)
    for (const lane of hub.lanes) {
      const badge = badgeOf(hub, lane, radius).box
      include((badge.x1 + badge.x2) / 2, (badge.y1 + badge.y2) / 2, (badge.x2 - badge.x1) / 2, (badge.y2 - badge.y1) / 2)
      // A Hub with a held ring has its Nodes fitted inside it, so the view is
      // the ring and its badges alone: the same for one Node or fifty.
      if (hub.ringHold !== undefined) continue
      for (const node of lane.nodes) {
        const at = place(node, node.r * VIEW.nodeLift)
        const r = node.r * VIEW.largest * at.scale
        include(at.x, at.y, r)
        // Its name, under it.
        include(at.x, at.y + r + nodeFont(hub), r)
      }
    }
  }

  return drawn.hubs.length === 0 ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : box
}

// ---- Drawing --------------------------------------------------------------------

// A colour mixed toward another: `amount` 0 keeps it, 1 is the other.
function mix(color: string, toward: string, amount: number): string {
  const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) || 0)
  const [a, b] = [channels(color), channels(toward)]
  return `#${a.map((value, i) => Math.round(value + ((b[i] ?? 0) - value) * amount).toString(16).padStart(2, '0')).join('')}`
}

// One palette as CSS custom properties. Each Lane `i` (LANES order) has its
// colour `--l<i>`, and its sphere's lit and shaded sides `--l<i>a`, `--l<i>z`.
function themeVars(palette: typeof PALETTE): string {
  const lanes = LANES.map((lane, i) => {
    const color = palette.lanes[lane]
    return `--l${i}:${color};--l${i}a:${mix(color, '#ffffff', 0.6)};--l${i}z:${mix(color, '#000000', 0.6)}`
  })
  return [
    `--bg:${palette.background}`,
    `--strand:${palette.strand}`,
    `--floor:${palette.floor}`,
    `--thread:${palette.thread}`,
    `--hub:${palette.hub}`,
    `--hubL:${palette.hubLight}`,
    `--hubD:${palette.hubDark}`,
    `--glow:${palette.glow}`,
    `--pulse:${palette.pulse}`,
    `--pulseOk:${palette.pulseOk}`,
    `--pulseNo:${palette.failedPulse}`,
    `--shadow:${palette.shadow}`,
    `--text:${palette.text}`,
    `--hover:${palette.hover}`,
    ...lanes,
  ].join(';')
}

// Both palettes as CSS, the light one for the app's light mode. The desktop
// draws an interactive Svg in a frame that declares `color-scheme: light
// dark`, so the drawing follows the app's mode with no word from the mod
// (which cannot read it). Colours are set through classes, never a second
// `style` attribute: an element's `style` is taken by its slide (`slide`,
// `fade`).
export function themeStyle(dark: typeof PALETTE = PALETTE, light: typeof PALETTE = LIGHT_PALETTE): string {
  const classes =
    '.pn{fill:Canvas}.bg{fill:var(--bg)}.st{stroke:var(--strand)}.th{stroke:var(--thread)}.sh{fill:var(--shadow)}' +
    LANES.map((_, i) => `.c${i}{color:var(--l${i})}`).join('')
  return `svg{${themeVars(dark)}}@media (prefers-color-scheme:light){svg{${themeVars(light)}}}${classes}`
}

// A gradient stop whose colour may be a custom property (`var(--x)`), which
// the `stop-color` attribute cannot take.
const stop = (offset: string, color: string, opacity?: string): string =>
  `<stop offset="${offset}" style="stop-color:${color}"${opacity === undefined ? '' : ` stop-opacity="${opacity}"`}/>`

// A Pulse layer's one themed colour, its Pulses', in both modes.
const pulseTheme = (dark: typeof PALETTE, light: typeof PALETTE = LIGHT_PALETTE): string =>
  `svg{--pulse:${dark.pulse};--pulseOk:${dark.pulseOk};--pulseNo:${dark.failedPulse}}` +
  `@media (prefers-color-scheme:light){svg{--pulse:${light.pulse};--pulseOk:${light.pulseOk};--pulseNo:${light.failedPulse}}}`

// A Pulse's halo: white at the heart, its colour, then nothing.
const halo = (id: string, color: string): string =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="#fff"/>` +
  `${stop('.35', color)}${stop('1', color, '0')}</radialGradient>`

// The shading shared by every sphere and glow, defined once.
function defs(palette: typeof PALETTE, hasFailed: boolean, fadeInMs = 0): string {
  const sphere = (id: string, light: string, mid: string, dark: string) =>
    `<radialGradient id="${id}" cx=".35" cy=".3" r=".75">` +
    `${stop('0', light)}${stop('.45', mid)}${stop('1', dark)}</radialGradient>`

  return (
    '<defs>' +
    sphere('sH', 'var(--hubL)', 'var(--hub)', 'var(--hubD)') +
    // One sphere per Lane, `s0` to `s8` in LANES order.
    LANES.map((_, i) => sphere(`s${i}`, `var(--l${i}a)`, `var(--l${i})`, `var(--l${i}z)`)).join('') +
    // The light and shade of a sphere alone, laid over a flat colour (a tinted Node).
    `<radialGradient id="sL" cx=".35" cy=".3" r=".75">${stop('0', '#fff', '.7')}${stop('.45', '#fff', '0')}${stop('1', '#000', '.45')}</radialGradient>` +
    `<radialGradient id="sG">${stop('0', 'var(--glow)', '.8')}${stop('1', 'var(--glow)', '0')}</radialGradient>` +
    // The floor disc: lit in the middle, fading to nothing at the rim.
    `<radialGradient id="sD">${stop('0', 'var(--floor)', '.7')}${stop('1', 'var(--floor)', '.08')}</radialGradient>` +
    // A badge's halo: its own colour (from `color`) fading out.
    `<radialGradient id="sB"><stop offset="0" stop-color="currentColor" stop-opacity=".35"/>` +
    `<stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient>` +
    halo('sP', 'var(--pulse)') +
    halo('sK', 'var(--pulseOk)') +
    // Only when a failure is drawn, so its colour appears for failures alone.
    // It is red in both modes.
    (hasFailed ? halo('sF', 'var(--pulseNo)') : '') +
    '</defs>' +
    // A Node's name is shown when it was chosen, or under the pointer; the
    // rest stay out of the way. Every name has a halo of the floor's colour,
    // so it reads where it crosses thread or another name. Under the pointer
    // the name is bold and the sphere outlined: a drawing cannot bring the
    // Node to the front, so it stands out where it is. A Lane badge's name is
    // small capitals.
    `<style>${themeStyle(palette)}text{font-family:ui-sans-serif,system-ui,sans-serif}` +
    `.n text{fill:var(--text);opacity:0;transition:opacity .2s;paint-order:stroke;` +
    `stroke:var(--bg);stroke-width:3px;stroke-linejoin:round}` +
    `.n:hover text,.h text{opacity:1}.n:hover text{font-weight:700;fill:var(--hover)}` +
    `.n:hover circle{stroke:var(--hover);stroke-width:1.2px}` +
    `.b text{text-transform:uppercase;letter-spacing:.12em;font-weight:600}` +
    // `p` shows a Pulse while it travels; `f` is a Node's flash as a Pulse
    // reaches it, bright and ringed in white, then fading back.
    `@keyframes p{0%,100%{opacity:1}}` +
    `@keyframes f{15%{filter:brightness(2.2);stroke:#fff;stroke-width:1.6px}}` +
    // `m` slides a thing in from its old place, `o` fades one in (tween.ts),
    // and `in` fades a whole new frame in over the one under it.
    `@keyframes m{from{transform:translate(var(--x),var(--y));animation-timing-function:cubic-bezier(${EASE.join(',')})}}` +
    `@keyframes o{from{opacity:0}}` +
    // `r` shows a Node (or its glow) as its Pulse reaches it.
    `@keyframes r{to{opacity:1}}` +
    // `g` is a working subagent's glow, breathing while it works.
    `.gl{animation:g 1.6s ease-in-out infinite}@keyframes g{50%{opacity:.35}}` +
    (fadeInMs > 0 ? `@keyframes in{from{opacity:0}}svg{animation:in ${whole(fadeInMs)}ms}` : '') +
    '</style>'
  )
}

// A Lane's badge on the outer ring: a soft halo of its colour, a bead where
// its spoke meets the ring, and its name in a pill outlined in its colour.
function drawBadge(hub: PlacedHub, lane: PlacedLane, radius: number, palette: typeof PALETTE, animate: Animate): string {
  const { at, size, box } = badgeOf(hub, lane, radius)
  const width = box.x2 - box.x1
  const height = box.y2 - box.y1
  const to = [n(at.x), n(at.y)]

  // Its colour is the Lane's class (`c<i>`, see `themeStyle`), so it follows
  // the app's light or dark mode; the parts take it as `currentColor`.
  return (
    `<g class="b c${LANES.indexOf(lane.lane)}"${slide(animate(`b${K}${hub.id}${K}${lane.lane}`, to), to)}>` +
    `<ellipse cx="${n(at.x)}" cy="${n(at.y)}" rx="${n(width * 0.85)}" ry="${n(height * 1.4)}" fill="url(#sB)"/>` +
    `<rect x="${n(box.x1)}" y="${n(box.y1)}" width="${n(width)}" height="${n(height)}" rx="${n(height / 2)}" ` +
    `class="bg" stroke="currentColor" stroke-width="${n(size * 0.12)}"/>` +
    `<text x="${n(at.x)}" y="${n(at.y + size * 0.35)}" font-size="${n(size)}" fill="currentColor">${esc(lane.lane)}</text></g>`
  )
}

// How far out along its Lane's spoke a Node stands, on the floor.
const awayOf = (hub: PlacedHub, lane: PlacedLane, node: PlacedNode): number => {
  const way = along(lane)
  return (node.x - hub.x) * way.x + (node.y - hub.y) * way.y
}

// Where a Node's tether meets its Lane's spoke, on the floor.
export function footOf(hub: PlacedHub, lane: PlacedLane, node: PlacedNode): Point {
  const way = along(lane)
  const away = awayOf(hub, lane, node)
  return { x: hub.x + way.x * away, y: hub.y + way.y * away }
}

// The fine thread of one Lane: each Node tied straight down to its foot on the
// spoke, and each row of Nodes linked to its neighbours. In a crowd only the
// middle Node of each row is tied down. `now` is the path shown at once; a
// piece touching a Node that waits for its Pulse (`waitOf` gives when it is
// shown, or null) waits with it, in `later`, keyed by that time: a link
// between two Nodes waits for the later of them.
function threadOf(
  hub: PlacedHub,
  lane: PlacedLane,
  isCrowded: boolean,
  waitOf: (node: PlacedNode) => number | null = () => null,
): { now: string; later: Map<number, string> } {
  const way = along(lane)
  // Rows are `pitch` apart, scaled with the Hub (a subagent's is smaller). A
  // scattered Node is threaded to whichever Nodes it lands nearest in distance.
  const pitch = (GEOMETRY.pitch * hub.r) / GEOMETRY.hubRadius
  const rows = new Map<number, { node: PlacedNode; side: number }[]>()
  for (const node of lane.nodes) {
    const side = -(node.x - hub.x) * way.y + (node.y - hub.y) * way.x
    const row = Math.round(awayOf(hub, lane, node) / pitch)
    rows.set(row, [...(rows.get(row) ?? []), { node, side }])
  }
  const point = (p: Placed) => `${whole(p.x)} ${whole(p.y)}`
  let now = ''
  const later = new Map<number, string>()
  // One straight piece, shown once every Node it touches is.
  const piece = (from: Placed, to: Placed, ...nodes: PlacedNode[]): void => {
    const d = `M${point(from)}L${point(to)}`
    const waits = nodes.map(waitOf).filter((at): at is number => at !== null)
    if (waits.length === 0) {
      now += d
      return
    }
    const at = Math.max(...waits)
    later.set(at, (later.get(at) ?? '') + d)
  }
  for (const members of rows.values()) {
    members.sort((a, b) => a.side - b.side)
    const tops = members.map(({ node }) => place(node, node.r * VIEW.nodeLift))
    // The row, Node to Node.
    for (let i = 1; i < members.length; i++) piece(tops[i - 1]!, tops[i]!, members[i - 1]!.node, members[i]!.node)
    const tied = isCrowded ? [members[Math.floor(members.length / 2)]!] : members
    for (const { node } of tied) piece(place(node, node.r * VIEW.nodeLift), place(footOf(hub, lane, node)), node)
  }

  return { now, later }
}

// A Pulse's route, as drawn: from the Hub out along its Lane's spoke to the
// Node's foot, then up the tether to the Node. `atFoot` is the share of the
// route (0 to 1) at which it reaches the foot; the Pulse moves at an even
// speed, so that is also the share of its time.
export function routeOf(
  hub: PlacedHub,
  lane: PlacedLane,
  node: PlacedNode,
): { points: [Placed, Placed, Placed]; atFoot: number } {
  const start = place(hub)
  const foot = place(footOf(hub, lane, node))
  const end = place(node, node.r * VIEW.nodeLift)
  const spoke = Math.hypot(foot.x - start.x, foot.y - start.y)
  const tether = Math.hypot(end.x - foot.x, end.y - foot.y)
  const total = spoke + tether

  return { points: [start, foot, end], atFoot: total === 0 ? 0 : spoke / total }
}

// When each Node lights, in ms from the frame's start, keyed by Hub and Node:
// as a Pulse on its way out reaches the Node's tether, or as one on its way
// back leaves the Node. Of several, the latest.
function lightTimes(frame: PlayingPulse[], hubs: Map<string, PlacedHub>): Map<string, number> {
  const lit = new Map<string, number>()
  for (const pulse of frame) {
    const hub = hubs.get(pulse.hub)
    const lane = hub?.lanes.find(one => one.lane === pulse.lane)
    const node = lane?.nodes.find(one => one.key === pulse.key)
    if (hub === undefined || lane === undefined || node === undefined) continue
    const at = pulse.begin + (pulse.direction === 'out' ? pulse.dur * routeOf(hub, lane, node).atFoot : 0)
    const key = `${hub.id}\u0000${node.key}`
    lit.set(key, Math.max(lit.get(key) ?? -Infinity, at))
  }

  return lit
}

// How long a Node's flash lasts; a light time further back than this is over.
const FLASH_MS = 700

// A Node with its name placed under it, at the Hub's font size (where
// `nameBox` says it is). A running Node's glow breathes on its own, between
// redraws; an idle one dims, but never below `VIEW.minOpacity`.
// A Pulse reaching the Node lights it: `litAt` is when, in ms from the frame's
// start, and the flash (`@keyframes f`) is a CSS animation delayed to then.
// When a Node may be seen, in ms from the frame's start: when its outbound
// Pulse reaches it. A Node new to the drawing waits whole (`isNew`); one
// already drawn waits only for its glow. `at` may be Infinity: its Pulse has
// not left yet.
export type Reveal = { at: number; isNew: boolean }

// Shown from `at` on: hidden till then, then fading in (`@keyframes r`).
const revealStyle = (at: number): string =>
  Number.isFinite(at) ? `animation:r 250ms ${whole(at)}ms forwards` : ''

function drawNode(
  node: PlacedNode,
  isNamed: boolean,
  font: number,
  litAt?: number,
  animate: Animate = inPlace,
  key = node.key,
  reveal?: Reveal,
): string {
  const at = place(node, node.r * VIEW.nodeLift)
  const to = [whole(at.x), whole(at.y)]
  const r = nodeRadius(node) * at.scale
  const waits = reveal !== undefined && reveal.at > 0
  const glowWaits = waits && !reveal.isNew
  const glow = node.isRunning
    ? `<circle class="glow" cx="${n(at.x)}" cy="${n(at.y)}" r="${n(r * 2.2)}" fill="url(#sG)"` +
      (glowWaits ? ` opacity="0" style="${revealStyle(reveal.at)}"` : '') +
      `><animate attributeName="r" values="${n(r * 1.8)};${n(r * 2.6)};${n(r * 1.8)}" dur="1.2s" repeatCount="indefinite"/></circle>`
    : ''
  // A new Node waiting for its Pulse is hidden whole, then fades in. It has
  // no slide yet (it was never drawn), so its style is its own.
  const slid = slide(animate(key, to), to)
  const shown =
    waits && reveal.isNew ? ` opacity="0"${revealStyle(reveal.at) === '' ? '' : ` style="${revealStyle(reveal.at)}"`}` : slid
  const opacity = VIEW.minOpacity + (1 - VIEW.minOpacity) * node.brightness
  const flash =
    litAt === undefined || litAt < -FLASH_MS ? '' : `animation:f ${FLASH_MS}ms ${Math.round(litAt)}ms`
  // A Hooks Node is tinted green to red by how near its last run came to its limit.
  const tint = node.heat === undefined || node.heat === null ? '' : `fill:hsl(${Math.round(120 * (1 - node.heat))} 65% 48%)`
  const circleStyle = [tint, flash].filter(part => part !== '').join(';')

  // Positions to the whole unit (about a pixel), radii to the tenth: there
  // can be 300 Nodes, and the difference cannot be seen.
  return (
    `<g class="n${isNamed ? ' h' : ''}"${shown}><title>${esc(hoverText(node))}</title>${glow}` +
    `<circle cx="${whole(at.x)}" cy="${whole(at.y)}" r="${n(r)}" fill-opacity="${n(opacity)}"${circleStyle === '' ? '' : ` style="${circleStyle}"`}/>` +
    // A tint is a flat colour, which would leave the Node a disc: the sphere's
    // light and shade go over it.
    (tint === '' ? '' : `<circle cx="${whole(at.x)}" cy="${whole(at.y)}" r="${n(r)}" fill="url(#sL)" fill-opacity="${n(opacity)}"/>`) +
    `<text x="${whole(at.x)}" y="${whole(at.y + r + font)}">${esc(clip(node.label, LABEL_CHARS))}</text></g>`
  )
}

function drawHub(
  hub: PlacedHub,
  palette: typeof PALETTE,
  lit: Map<string, number>,
  animate: Animate = inPlace,
  reveals: ReadonlyMap<string, Reveal> = new Map(),
): string {
  const floor = place(hub)
  const nodes = hub.lanes.flatMap(lane => lane.nodes)
  const isCrowded = nodes.length > VIEW.crowd
  const named = chooseNames(hub)
  const font = nodeFont(hub)
  const radius = ringRadius(hub)
  const id = `${K}${hub.id}`
  // The slide of the Hub or its Nodes that ends last: their thread and
  // shadows fade in over it, rather than slide.
  const moving = { anim: null as Anim | null }
  const track: Animate = (key, to) => {
    const anim = animate(key, to)
    const was = moving.anim
    if (anim !== null && (was === null || anim.delay + anim.dur > was.delay + was.dur)) moving.anim = anim
    return anim
  }
  const flat = (points: Placed[]): number[] => points.flatMap(p => [whole(p.x), whole(p.y)])

  // The floor: a disc, lit in the middle, inside the outer ring the badges
  // sit on, both traced in perspective.
  const outer = flat(floorRing(hub, radius))
  const rings = drawPath(
    outer,
    ` fill="url(#sD)" class="st" stroke-width="${n(hub.r * 0.05)}" stroke-opacity=".7"`,
    animate(`r${id}`, outer),
    true,
  )
  // Web rings: threads crossing every spoke, each at the same share of its
  // spoke's length, so they stay even however far the Hub has slid.
  const anchors = hub.lanes.map(lane => anchorOf(hub, lane, radius))
  const web = Array.from({ length: VIEW.webRings }, (_, k) => {
    const share = (k + 1) / (VIEW.webRings + 1)
    return flat(anchors.map(end => place({ x: hub.x + (end.x - hub.x) * share, y: hub.y + (end.y - hub.y) * share })))
  }).flat()
  const webRings = drawPath(
    web,
    ` fill="none" class="th" stroke-width="${n(hub.r * 0.025)}" stroke-opacity=".3"`,
    animate(`w${id}`, web),
    true,
    anchors.length * 2,
  )
  // A spoke for each Lane, from the Hub out to its badge, in the Lane's colour.
  const spokes = hub.lanes
    .map((lane, i) => {
      const end = place(anchors[i] ?? anchorOf(hub, lane, radius))
      const ends = [n(floor.x), n(floor.y), n(end.x), n(end.y)]
      return drawLine(ends, ` class="c${LANES.indexOf(lane.lane)}" stroke="currentColor"`, animate(`s${id}${K}${lane.lane}`, ends))
    })
    .join('')
  // A new Node waiting for its Pulse casts no shadow and hangs by no tether
  // yet: both show with the sphere, as the Pulse reaches it.
  const waitingFor = (node: PlacedNode): Reveal | undefined => {
    const reveal = reveals.get(`${hub.id}${K}${node.key}`)
    return reveal?.isNew === true ? reveal : undefined
  }
  const threads = hub.lanes.map(lane => threadOf(hub, lane, isCrowded, node => waitingFor(node)?.at ?? null))
  const thread = threads.map(one => one.now).join('')
  // The pieces that wait for a new Node, grouped by when it shows.
  const waitingThread = new Map<number, string>()
  for (const { later } of threads) for (const [at, d] of later) waitingThread.set(at, (waitingThread.get(at) ?? '') + d)
  const casting = isCrowded ? nodes.filter(node => named.has(node.key) || node.isRunning) : nodes
  const shadows = [
    { at: floor, r: hub.r * 0.9, reveal: undefined as Reveal | undefined },
    ...casting.map(node => ({ at: place(node), r: nodeRadius(node), reveal: waitingFor(node) })),
  ]
    .map(({ at, r, reveal }) => {
      const hidden =
        reveal === undefined
          ? ''
          : ` opacity="0"${revealStyle(reveal.at) === '' ? '' : ` style="${revealStyle(reveal.at)}"`}`
      return `<ellipse cx="${whole(at.x)}" cy="${whole(at.y)}" rx="${n(r * at.scale)}" ry="${n(r * VIEW.squash * 0.6 * at.scale)}"${hidden}/>`
    })
    .join('')
  const badges = hub.lanes.map(lane => drawBadge(hub, lane, radius, palette, animate)).join('')

  // Lanes from the back to the front, each with its own colour and its Nodes
  // in depth order, and the Hub where it stands among them, so a nearer
  // sphere covers a farther one.
  const top = place(hub, hub.r * VIEW.hubLift)
  const hubAt = [n(top.x), n(top.y)]
  const hubSphere = {
    depth: 0,
    svg: `<circle cx="${hubAt[0]}" cy="${hubAt[1]}" r="${n(hub.r * top.scale)}" fill="url(#sH)"${slide(track(`h${id}`, hubAt), hubAt)}/>`,
  }
  const lanes = hub.lanes.map(lane => ({
    depth: along(lane).y,
    svg:
      lane.nodes.length === 0
        ? ''
        : `<g fill="url(#s${LANES.indexOf(lane.lane)})">` +
          [...lane.nodes]
            .sort((a, b) => a.y - b.y)
            .map(node =>
              drawNode(
                node,
                named.has(node.key),
                font,
                lit.get(`${hub.id}\u0000${node.key}`),
                track,
                `n${id}${K}${lane.lane}${K}${node.key}`,
                reveals.get(`${hub.id}${K}${node.key}`),
              ),
            )
            .join('') +
          '</g>',
  }))
  const spheres = [...lanes, hubSphere]
    .sort((a, b) => a.depth - b.depth)
    .map(part => part.svg)
    .join('')
  const settling = fade(moving.anim)

  return (
    `<g opacity="${n(hub.opacity)}" text-anchor="middle" font-size="${n(font)}">` +
    rings +
    webRings +
    `<g stroke-width="${n(hub.r * 0.05)}" stroke-opacity=".7">${spokes}</g>` +
    `<g class="sh" opacity=".35"${settling}>${shadows}</g>` +
    (thread === ''
      ? ''
      : `<path d="${thread}" fill="none" class="th" stroke-width="${n(hub.r * 0.032)}" stroke-opacity=".65"${settling}/>`) +
    // A new Node's tether, hidden until its Pulse reaches it, as it is.
    [...waitingThread]
      .map(([at, d]) => {
        const style = revealStyle(at)
        return `<path d="${d}" fill="none" class="th" stroke-width="${n(hub.r * 0.032)}" stroke-opacity=".65" opacity="0"${style === '' ? '' : ` style="${style}"`}/>`
      })
      .join('') +
    badges +
    spheres +
    '</g>'
  )
}

// One Pulse: a glowing dot that is hidden except while it travels (the CSS
// animation `p` shows it), riding the Lane's coloured spoke out from the Hub
// and up the Node's tether, or the same way back (or, if the Node has been
// merged away, the whole spoke out to the Lane's badge). `begin` is in whole
// milliseconds and may be negative, which is how a redraw continues a Pulse
// already under way.
function drawPulse(pulse: PlayingPulse, hubs: Map<string, PlacedHub>): string {
  const hub = hubs.get(pulse.hub)
  const lane = hub?.lanes.find(one => one.lane === pulse.lane)
  if (hub === undefined || lane === undefined) return ''

  const node = lane.nodes.find(one => one.key === pulse.key)
  const points =
    node === undefined ? [place(hub), place(anchorOf(hub, lane))] : routeOf(hub, lane, node).points
  const route = (pulse.direction === 'out' ? points : [...points].reverse()).map(
    p => `${whole(p.x)} ${whole(p.y)}`,
  )
  const begin = Math.round(pulse.begin)
  const dur = Math.round(pulse.dur)

  // Shown and moved on the one SMIL clock, so it is never seen standing at
  // the drawing's origin for a frame (as it was when CSS showed it and SMIL
  // moved it: the two clocks start and stop a frame apart). Once there, it
  // stays at its end, out of sight.
  const timing = `begin="${begin}ms" dur="${dur}ms"`
  return (
    // The fill comes from the group all Pulses are in; a failure has its own.
    // Out in the group's colour (`sP`); back green (`sK`), or red (`sF`) for a failure.
    `<circle r="${n(hub.r * 0.25)}"${pulse.failed ? ' fill="url(#sF)"' : pulse.direction === 'in' ? ' fill="url(#sK)"' : ''} opacity="0">` +
    `<animateMotion path="M${route.join('L')}" ${timing} fill="freeze"/>` +
    `<set attributeName="opacity" to="1" ${timing}/></circle>`
  )
}

// The view onto a drawing, shared by the drawing and its Pulse layers so they
// line up exactly. `fill` as for `buildSvg`.
// Two boxes as one, around both.
export const unionBounds = (a: Bounds, b: Bounds): Bounds => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
})

// `hold`: a box the view keeps around the drawing even where the drawing is
// smaller, so a view that grew does not shrink back frame by frame (the
// plate would zoom in and out as things arrive).
function frameBox(drawn: Layout, fillOption?: number, hold?: Bounds) {
  const { minX, minY, maxX, maxY } = hold === undefined ? viewBounds(drawn) : unionBounds(viewBounds(drawn), hold)
  // No margin at the sides: the ring is the edge of the drawing, and with
  // `fill` it spans that share of the pane.
  const drawnWidth = maxX - minX
  const fill = fillOption === undefined ? 1 : Math.min(1, Math.max(0.05, fillOption))
  const width = drawnWidth / fill
  const height = maxY - minY + 2 * MARGIN
  const left = (minX + maxX) / 2 - width / 2
  const boxAt = [n(left), n(minY - MARGIN), n(width), n(height)]
  // A width wider than any pane, and the height in proportion: the surface
  // draws the SVG as wide as it has room for and scales the height with it.
  // A bare `width="100%"` names no height, and gets the 150 px default.
  const size =
    fillOption === undefined ? '' : ` width="${PIXEL_WIDTH}" height="${n((PIXEL_WIDTH * height) / width)}"`
  return { left, minY, width, height, boxAt, box: boxAt.join(' '), size }
}

// A Pulse layer: a transparent SVG over the drawing holding only `pulses`
// (the ones that started at one draw) and the flash of each Node they reach.
// It is drawn once and never changed, so its Pulses run start to finish on
// one clock: no later drawing can restart them. `until` is when everything in
// it is over, in ms from its start.
export function buildPulseSvg(
  drawn: Layout,
  pulses: PlayingPulse[],
  palette: typeof PALETTE = PALETTE,
  options: { fill?: number; hold?: Bounds } = {},
): Svg & { until?: number } {
  const hubs = new Map(drawn.hubs.map(hub => [hub.id, hub]))
  const { width, height, box, size } = frameBox(drawn, options.fill, options.hold)
  // A Node lights as a Pulse reaches it: a bright halo over it, fading.
  const flashes = [...lightTimes(pulses, hubs)]
    .map(([key, at]) => {
      const [hubId, nodeKey] = key.split('\u0000')
      const hub = hubs.get(hubId ?? '')
      const node = hub?.lanes.flatMap(lane => lane.nodes).find(one => one.key === nodeKey)
      if (node === undefined) return ''
      const top = place(node, node.r * VIEW.nodeLift)
      return (
        `<circle cx="${whole(top.x)}" cy="${whole(top.y)}" r="${n(nodeRadius(node) * top.scale * 1.9)}" ` +
        `opacity="0" style="animation:f ${FLASH_MS}ms ${whole(at)}ms"/>`
      )
    })
    .join('')
  const until = Math.max(0, ...pulses.map(pulse => pulse.begin + pulse.dur)) + FLASH_MS
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"${size}>` +
    `<defs>${halo('sP', 'var(--pulse)')}${halo('sK', 'var(--pulseOk)')}${pulses.some(pulse => pulse.failed) ? halo('sF', 'var(--pulseNo)') : ''}</defs>` +
    `<style>${pulseTheme(palette)}@keyframes p{0%,100%{opacity:1}}@keyframes f{0%,100%{opacity:0}15%{opacity:.9}}</style>` +
    `<g fill="url(#sP)">${flashes}${pulses.map(pulse => drawPulse(pulse, hubs)).join('')}</g>` +
    '</svg>'

  return svg.length > SVG_LIMIT
    ? { ok: false, chars: svg.length, limit: SVG_LIMIT }
    : { ok: true, svg, aspect: height / width, until }
}

export function buildSvg(
  drawn: Layout,
  frame: PlayingPulse[],
  palette: typeof PALETTE = PALETTE,
  // `fill` (0 to 1) makes the SVG as wide as the room it is drawn in, with the
  // drawing taking that share of the width, centred. As the drawing grows it
  // is scaled down to keep that share. Left out, the SVG is exactly the
  // drawing and names no width.
  // `motion` slides each thing from where the frames before left it (see
  // tween.ts); left out, everything is drawn in place. `fadeInMs` fades the
  // whole frame in over whatever is under it.
  // `reveals`: Nodes (or their glow) that wait for their Pulse, keyed by Hub
  // id and Node key joined by U+0000.
  // `agents`: the subagents' labels, drawn under the Agents badge.
  options: {
    fill?: number
    motion?: Motion
    fadeInMs?: number
    reveals?: ReadonlyMap<string, Reveal>
    agents?: readonly AgentView[]
    // A box the view keeps around the drawing (see `frameBox`); the drawing's
    // Pulse layers must be given the same one to line up.
    hold?: Bounds
    // The session's token total, in the view's top left corner: `text` is
    // always shown, `hover` is its tooltip.
    tokens?: { text: string; hover: string }
  } = {},
): Svg {
  const animate = options.motion?.animate ?? inPlace
  const hubs = new Map(drawn.hubs.map(hub => [hub.id, hub]))
  const lit = lightTimes(frame, hubs)
  const { left, minY, width, height, boxAt, box, size } = frameBox(drawn, options.fill, options.hold)
  // As the drawing grows or shrinks, the view zooms to it rather than jumps.
  const zoom = animate('view', boxAt)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"${size}>` +
    // The zoom starts from the old view's left, top and width, but at this
    // frame's shape: the pane draws this frame at its own height, so that is
    // exactly the picture the frame before showed, pixel for pixel, and the
    // view keeps one shape all the way (no squash, no jump).
    (zoom === null
      ? ''
      : tweenAttr(
          'viewBox',
          zoom,
          [zoom.from[0] ?? 0, zoom.from[1] ?? 0, zoom.from[2] ?? 0, ((zoom.from[2] ?? 0) * height) / width].map(n).join(' '),
          box,
        )) +
    defs(palette, frame.some(pulse => pulse.failed), options.fadeInMs) +
    // The backdrop. The desktop shows each new drawing in a fresh frame, blank
    // until it loads, so the latest few are stacked and each must hide the ones
    // under it: left transparent, their floors, halos and names add up (the
    // pane darkens while drawings arrive and lightens as they settle) and the
    // old ones ghost through the new. It is painted in the page's own canvas
    // colour (`.pn`), not a palette colour, so it is the pane's colour with no
    // theme and never a brown or cream block. Far past the view, so it is still
    // covered while the view zooms.
    (zoom === null
      ? `<rect x="${n(left)}" y="${n(minY - MARGIN)}" width="${n(width)}" height="${n(height)}" class="pn"/>`
      : `<rect x="-1e5" y="-1e5" width="2e5" height="2e5" class="pn"/>`) +
    // A subagent's Hub is tied to its parent's by a Strand on the floor,
    // which fades with it.
    drawn.hubs
      .map(hub => {
        const parent = hub.parent === null ? undefined : hubs.get(hub.parent)
        if (parent === undefined) return ''
        const from = place(parent)
        const to = place(hub)
        const ends = [n(from.x), n(from.y), n(to.x), n(to.y)]
        return drawLine(
          ends,
          ` class="st" stroke-width="${n(hub.r * 0.06)}" opacity="${n(hub.opacity)}"`,
          animate(`t${K}${hub.id}`, ends),
        )
      })
      .join('') +
    drawn.hubs.map(hub => drawHub(hub, palette, lit, animate, options.reveals)).join('') +
    drawn.hubs.map(hub => drawAgents(hub, options.agents ?? [])).join('') +
    // Anchored to the view's own edge, so it stays in the corner as the view grows.
    (options.tokens === undefined
      ? ''
      : `<g class="tk"><title>${esc(options.tokens.hover)}</title>` +
        `<text x="${n(left + 8)}" y="${n(minY - MARGIN + 15)}" font-size="11" fill="var(--text)" opacity=".8">${esc(options.tokens.text)}</text></g>`) +
    `<g fill="url(#sP)">${frame.map(pulse => drawPulse(pulse, hubs)).join('')}</g>` +
    '</svg>'

  return svg.length > SVG_LIMIT
    ? { ok: false, chars: svg.length, limit: SVG_LIMIT }
    : { ok: true, svg, aspect: height / width }
}

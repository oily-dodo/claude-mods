import { GEOMETRY } from './layout'
import type { Bounds, Layout, PlacedHub, PlacedLane, PlacedNode, Point } from './layout'
import { LANES } from './model'
import type { PlayingPulse } from './pulses'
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
  pulse: '#fff1d6',
  failedPulse: '#ef4444',
  shadow: '#000000',
  // Node names.
  text: '#e7d8c6',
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
  // farthest Node, and never nearer the Hub than `ringMin` Hub radii.
  ringGap: 1.6,
  ringMin: 4.2,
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

// The outer ring's radius on the floor: clear of the farthest Node, so every
// badge sits outside them all, and the same for every Lane.
export function ringRadius(hub: PlacedHub): number {
  const farthest = Math.max(
    0,
    ...hub.lanes.flatMap(lane =>
      lane.nodes.map(node => Math.hypot(node.x - hub.x, node.y - hub.y) + node.r * VIEW.largest),
    ),
  )
  return Math.max(hub.r * VIEW.ringMin, farthest + hub.r * VIEW.ringGap)
}

// A ring of `radius` around the Hub, on the floor, as drawn: traced through
// points so it bends with the perspective, and passes exactly through the
// badges (or the spokes) that sit on it.
export function floorRing(hub: PlacedHub, radius: number, points = VIEW.ringPoints): Placed[] {
  return Array.from({ length: points }, (_, i) => {
    const angle = (i / points) * 2 * Math.PI
    return place({ x: hub.x + Math.cos(angle) * radius, y: hub.y + Math.sin(angle) * radius })
  })
}

// Where a Lane's badge sits on the floor: on the outer ring, at its angle.
export function anchorOf(hub: PlacedHub, lane: PlacedLane, radius = ringRadius(hub)): Point {
  const way = along(lane)
  return { x: hub.x + way.x * radius, y: hub.y + way.y * radius }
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
  return {
    at,
    size,
    box: { x1: at.x - width / 2, x2: at.x + width / 2, y1: at.y - height / 2, y2: at.y + height / 2 },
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
    const radius = ringRadius(hub)
    for (const point of floorRing(hub, radius)) include(point.x, point.y, 0)
    for (const lane of hub.lanes) {
      const badge = badgeOf(hub, lane, radius).box
      include((badge.x1 + badge.x2) / 2, (badge.y1 + badge.y2) / 2, (badge.x2 - badge.x1) / 2, (badge.y2 - badge.y1) / 2)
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

// The shading shared by every sphere and glow, defined once.
function defs(palette: typeof PALETTE, hasFailed: boolean): string {
  const sphere = (id: string, light: string, mid: string, dark: string) =>
    `<radialGradient id="${id}" cx=".35" cy=".3" r=".75">` +
    `<stop offset="0" stop-color="${light}"/><stop offset=".45" stop-color="${mid}"/>` +
    `<stop offset="1" stop-color="${dark}"/></radialGradient>`
  const halo = (id: string, color: string) =>
    `<radialGradient id="${id}"><stop offset="0" stop-color="#fff"/>` +
    `<stop offset=".35" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`

  return (
    '<defs>' +
    sphere('sH', palette.hubLight, palette.hub, palette.hubDark) +
    // One sphere per Lane, `s0` to `s8` in LANES order.
    LANES.map((lane, i) => {
      const color = palette.lanes[lane]
      return sphere(`s${i}`, mix(color, '#ffffff', 0.6), color, mix(color, '#000000', 0.6))
    }).join('') +
    `<radialGradient id="sG"><stop offset="0" stop-color="${palette.glow}" stop-opacity=".8"/>` +
    `<stop offset="1" stop-color="${palette.glow}" stop-opacity="0"/></radialGradient>` +
    // The floor disc: lit in the middle, fading to nothing at the rim.
    `<radialGradient id="sD"><stop offset="0" stop-color="${palette.floor}" stop-opacity=".7"/>` +
    `<stop offset="1" stop-color="${palette.floor}" stop-opacity=".08"/></radialGradient>` +
    // A badge's halo: its own colour (from `color`) fading out.
    `<radialGradient id="sB"><stop offset="0" stop-color="currentColor" stop-opacity=".35"/>` +
    `<stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient>` +
    halo('sP', palette.pulse) +
    // Only when a failure is drawn, so its colour appears for failures alone.
    (hasFailed ? halo('sF', palette.failedPulse) : '') +
    '</defs>' +
    // A Node's name is shown when it was chosen, or under the pointer; the
    // rest stay out of the way. Every name has a halo of the floor's colour,
    // so it reads where it crosses thread or another name. Under the pointer
    // the name is bold and the sphere outlined: a drawing cannot bring the
    // Node to the front, so it stands out where it is. A Lane badge's name is
    // small capitals.
    `<style>text{font-family:ui-sans-serif,system-ui,sans-serif}` +
    `.n text{fill:${palette.text};opacity:0;transition:opacity .2s;paint-order:stroke;` +
    `stroke:${palette.background};stroke-width:3px;stroke-linejoin:round}` +
    `.n:hover text,.h text{opacity:1}.n:hover text{font-weight:700;fill:#fff}` +
    `.n:hover circle{stroke:#fff;stroke-width:1.2px}` +
    `.b text{text-transform:uppercase;letter-spacing:.12em;font-weight:600}</style>`
  )
}

// A Lane's badge on the outer ring: a soft halo of its colour, a bead where
// its spoke meets the ring, and its name in a pill outlined in its colour.
function drawBadge(hub: PlacedHub, lane: PlacedLane, radius: number, palette: typeof PALETTE): string {
  const { at, size, box } = badgeOf(hub, lane, radius)
  const color = palette.lanes[lane.lane]
  const width = box.x2 - box.x1
  const height = box.y2 - box.y1

  return (
    `<g class="b" color="${color}">` +
    `<ellipse cx="${n(at.x)}" cy="${n(at.y)}" rx="${n(width * 0.85)}" ry="${n(height * 1.4)}" fill="url(#sB)"/>` +
    `<rect x="${n(box.x1)}" y="${n(box.y1)}" width="${n(width)}" height="${n(height)}" rx="${n(height / 2)}" ` +
    `fill="${palette.background}" stroke="${color}" stroke-width="${n(size * 0.12)}"/>` +
    `<text x="${n(at.x)}" y="${n(at.y + size * 0.35)}" font-size="${n(size)}" fill="${color}">${esc(lane.lane)}</text></g>`
  )
}

// The fine thread of one Lane, as one path: each Node tied straight down to
// its foot on the spoke, and each row of Nodes linked to its neighbours. In a
// crowd only the middle Node of each row is tied down.
function threadOf(hub: PlacedHub, lane: PlacedLane, isCrowded: boolean): string {
  const way = along(lane)
  // Rows are `pitch` apart, scaled with the Hub (a subagent's is smaller).
  const pitch = (GEOMETRY.pitch * hub.r) / GEOMETRY.hubRadius
  const rows = new Map<number, { node: PlacedNode; side: number; away: number }[]>()
  for (const node of lane.nodes) {
    const dx = node.x - hub.x
    const dy = node.y - hub.y
    const away = dx * way.x + dy * way.y
    const side = -dx * way.y + dy * way.x
    const row = Math.round(away / pitch)
    rows.set(row, [...(rows.get(row) ?? []), { node, side, away }])
  }
  const point = (p: Placed) => `${whole(p.x)} ${whole(p.y)}`
  let d = ''
  for (const members of rows.values()) {
    members.sort((a, b) => a.side - b.side)
    const tops = members.map(({ node }) => place(node, node.r * VIEW.nodeLift))
    // The row, Node to Node.
    if (tops.length > 1) d += `M${tops.map(point).join('L')}`
    const tied = isCrowded ? [members[Math.floor(members.length / 2)]!] : members
    for (const { node, away } of tied) {
      const foot = place({ x: hub.x + way.x * away, y: hub.y + way.y * away })
      d += `M${point(place(node, node.r * VIEW.nodeLift))}L${point(foot)}`
    }
  }

  return d
}

// A Node with its name placed under it, at the Hub's font size (where
// `nameBox` says it is). A running Node's glow breathes on its own, between
// redraws; an idle one dims, but never below `VIEW.minOpacity`.
function drawNode(node: PlacedNode, isNamed: boolean, font: number): string {
  const at = place(node, node.r * VIEW.nodeLift)
  const r = nodeRadius(node) * at.scale
  const glow = node.isRunning
    ? `<circle class="glow" cx="${n(at.x)}" cy="${n(at.y)}" r="${n(r * 2.2)}" fill="url(#sG)">` +
      `<animate attributeName="r" values="${n(r * 1.8)};${n(r * 2.6)};${n(r * 1.8)}" dur="1.2s" repeatCount="indefinite"/></circle>`
    : ''
  const opacity = VIEW.minOpacity + (1 - VIEW.minOpacity) * node.brightness

  // Positions to the whole unit (about a pixel), radii to the tenth: there
  // can be 300 Nodes, and the difference cannot be seen.
  return (
    `<g class="n${isNamed ? ' h' : ''}"><title>${esc(hoverText(node))}</title>${glow}` +
    `<circle cx="${whole(at.x)}" cy="${whole(at.y)}" r="${n(r)}" fill-opacity="${n(opacity)}"/>` +
    `<text x="${whole(at.x)}" y="${whole(at.y + r + font)}">${esc(clip(node.label, LABEL_CHARS))}</text></g>`
  )
}

function drawHub(hub: PlacedHub, palette: typeof PALETTE): string {
  const floor = place(hub)
  const nodes = hub.lanes.flatMap(lane => lane.nodes)
  const isCrowded = nodes.length > VIEW.crowd
  const named = chooseNames(hub)
  const font = nodeFont(hub)
  const radius = ringRadius(hub)

  // The floor: a disc, lit in the middle, inside the outer ring the badges
  // sit on, both traced in perspective.
  const trace = (points: Placed[]) => `M${points.map(p => `${whole(p.x)} ${whole(p.y)}`).join('L')}Z`
  const outer = trace(floorRing(hub, radius))
  const rings = `<path d="${outer}" fill="url(#sD)" stroke="${palette.strand}" stroke-width="${n(hub.r * 0.05)}" stroke-opacity=".7"/>`
  // Web rings: threads crossing every spoke, evenly spaced out to the ring.
  const webRings = Array.from({ length: VIEW.webRings }, (_, k) => {
    const away = (radius * (k + 1)) / (VIEW.webRings + 1)
    return trace(hub.lanes.map(lane => place(anchorOf(hub, lane, away))))
  }).join('')
  // A spoke for each Lane, from the Hub out to its badge, in the Lane's colour.
  const spokes = hub.lanes
    .map(lane => {
      const end = place(anchorOf(hub, lane, radius))
      return `<line x1="${n(floor.x)}" y1="${n(floor.y)}" x2="${n(end.x)}" y2="${n(end.y)}" stroke="${palette.lanes[lane.lane]}"/>`
    })
    .join('')
  const thread = hub.lanes.map(lane => threadOf(hub, lane, isCrowded)).join('')
  const casting = isCrowded ? nodes.filter(node => named.has(node.key) || node.isRunning) : nodes
  const shadows = [
    { at: floor, r: hub.r * 0.9 },
    ...casting.map(node => ({ at: place(node), r: nodeRadius(node) })),
  ]
    .map(
      ({ at, r }) =>
        `<ellipse cx="${whole(at.x)}" cy="${whole(at.y)}" rx="${n(r * at.scale)}" ry="${n(r * VIEW.squash * 0.6 * at.scale)}"/>`,
    )
    .join('')
  const badges = hub.lanes.map(lane => drawBadge(hub, lane, radius, palette)).join('')

  // Lanes from the back to the front, each with its own colour and its Nodes
  // in depth order, and the Hub where it stands among them, so a nearer
  // sphere covers a farther one.
  const top = place(hub, hub.r * VIEW.hubLift)
  const hubSphere = {
    depth: 0,
    svg: `<circle cx="${n(top.x)}" cy="${n(top.y)}" r="${n(hub.r * top.scale)}" fill="url(#sH)"/>`,
  }
  const lanes = hub.lanes.map(lane => ({
    depth: along(lane).y,
    svg:
      lane.nodes.length === 0
        ? ''
        : `<g fill="url(#s${LANES.indexOf(lane.lane)})">` +
          [...lane.nodes]
            .sort((a, b) => a.y - b.y)
            .map(node => drawNode(node, named.has(node.key), font))
            .join('') +
          '</g>',
  }))
  const spheres = [...lanes, hubSphere]
    .sort((a, b) => a.depth - b.depth)
    .map(part => part.svg)
    .join('')

  return (
    `<g opacity="${n(hub.opacity)}" text-anchor="middle" font-size="${n(font)}">` +
    rings +
    `<path d="${webRings}" fill="none" stroke="${palette.thread}" stroke-width="${n(hub.r * 0.025)}" stroke-opacity=".3"/>` +
    `<g stroke-width="${n(hub.r * 0.05)}" stroke-opacity=".7">${spokes}</g>` +
    `<g fill="${palette.shadow}" opacity=".35">${shadows}</g>` +
    (thread === ''
      ? ''
      : `<path d="${thread}" fill="none" stroke="${palette.thread}" stroke-width="${n(hub.r * 0.032)}" stroke-opacity=".65"/>`) +
    badges +
    spheres +
    '</g>'
  )
}

// One Pulse: a glowing dot that is hidden except while it travels, riding a
// straight path between the Hub and the Node (or, if the Node has been merged
// away, the Lane's badge on the outer ring). `begin` is in whole milliseconds
// and may be negative, which is how a redraw continues a Pulse already under
// way.
function drawPulse(pulse: PlayingPulse, hubs: Map<string, PlacedHub>): string {
  const hub = hubs.get(pulse.hub)
  const lane = hub?.lanes.find(one => one.lane === pulse.lane)
  if (hub === undefined || lane === undefined) return ''

  const node = lane.nodes.find(one => one.key === pulse.key)
  const near = place(hub, hub.r * VIEW.hubLift)
  const far = node === undefined ? place(anchorOf(hub, lane)) : place(node, node.r * VIEW.nodeLift)
  const from = `${n(near.x)} ${n(near.y)}`
  const to = `${n(far.x)} ${n(far.y)}`
  const path = pulse.direction === 'out' ? `M${from} L${to}` : `M${to} L${from}`
  const when = `begin="${Math.round(pulse.begin)}ms" dur="${Math.round(pulse.dur)}ms"`

  return (
    // The fill comes from the group all Pulses are in; a failure has its own.
    `<circle r="${n(hub.r * 0.25)}"${pulse.failed ? ' fill="url(#sF)"' : ''} opacity="0">` +
    `<set attributeName="opacity" to="1" ${when}/>` +
    `<animateMotion path="${path}" ${when}/></circle>`
  )
}

export function buildSvg(
  drawn: Layout,
  frame: PlayingPulse[],
  palette: typeof PALETTE = PALETTE,
  // `fill` (0 to 1) makes the SVG as wide as the room it is drawn in, with the
  // drawing taking that share of the width, centred. As the drawing grows it
  // is scaled down to keep that share. Left out, the SVG is exactly the
  // drawing and names no width.
  options: { fill?: number } = {},
): Svg {
  const hubs = new Map(drawn.hubs.map(hub => [hub.id, hub]))
  const { minX, minY, maxX, maxY } = viewBounds(drawn)
  const drawnWidth = maxX - minX + 2 * MARGIN
  const fill = options.fill === undefined ? 1 : Math.min(1, Math.max(0.05, options.fill))
  const width = drawnWidth / fill
  const height = maxY - minY + 2 * MARGIN
  const left = (minX + maxX) / 2 - width / 2
  const box = [n(left), n(minY - MARGIN), n(width), n(height)].join(' ')
  // A width wider than any pane, and the height in proportion: the surface
  // draws the SVG as wide as it has room for and scales the height with it.
  // A bare `width="100%"` names no height, and gets the 150 px default.
  const size =
    options.fill === undefined
      ? ''
      : ` width="${PIXEL_WIDTH}" height="${n((PIXEL_WIDTH * height) / width)}"`
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"${size}>` +
    defs(palette, frame.some(pulse => pulse.failed)) +
    `<rect x="${n(left)}" y="${n(minY - MARGIN)}" width="${n(width)}" height="${n(height)}" fill="${palette.background}"/>` +
    // A subagent's Hub is tied to its parent's by a Strand on the floor,
    // which fades with it.
    drawn.hubs
      .map(hub => {
        const parent = hub.parent === null ? undefined : hubs.get(hub.parent)
        if (parent === undefined) return ''
        const from = place(parent)
        const to = place(hub)
        return (
          `<line x1="${n(from.x)}" y1="${n(from.y)}" x2="${n(to.x)}" y2="${n(to.y)}" ` +
          `stroke="${palette.strand}" stroke-width="${n(hub.r * 0.06)}" opacity="${n(hub.opacity)}"/>`
        )
      })
      .join('') +
    drawn.hubs.map(hub => drawHub(hub, palette)).join('') +
    `<g fill="url(#sP)">${frame.map(pulse => drawPulse(pulse, hubs)).join('')}</g>` +
    '</svg>'

  return svg.length > SVG_LIMIT
    ? { ok: false, chars: svg.length, limit: SVG_LIMIT }
    : { ok: true, svg, aspect: height / width }
}

import { LANES } from './model'
import type { HubView, NodeView, Snapshot } from './model'
import type { Lane } from './types'

export type Point = { x: number; y: number }

// A Node with the place it is drawn: its centre and its radius.
export type PlacedNode = NodeView & Point & { r: number }

export type PlacedLane = {
  lane: Lane
  // Degrees, 0 = right, 90 = down (SVG's y axis), fixed per Lane.
  angle: number
  nodes: PlacedNode[]
  merged: number
  // Where the "+N more" marker is drawn: one row past the last Node. Null when
  // nothing on this Lane was merged away.
  mergedAt: (Point & { r: number }) | null
  // The far end of this Lane's Strand, on its axis. The Strand runs from the
  // Hub's centre to here, and is never shorter than the first row.
  end: Point
  // Where the Lane's name is drawn: past the Strand's end, and past the labels
  // of the Nodes there, so neither covers the other.
  labelAt: Point
}

export type PlacedHub = Omit<HubView, 'lanes'> &
  Point & {
    r: number
    lanes: PlacedLane[]
    // The centre of the outer ring, when the Hub has slid off it to make room
    // on its busy side (see pivot.ts). Left out, the ring is centred on the Hub.
    ring?: Point
    // The outer ring's radius is never less than this: held by the wiring so
    // the ring only ever grows (in steps), and the view zooms out rarely.
    ringHold?: number
  }

// A Hub always comes before the subagents below it. The main Hub is at the
// origin and everything else is placed relative to it.
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number }

export type Layout = {
  hubs: PlacedHub[]
  // The box around everything drawn, for the SVG's viewBox.
  bounds: Bounds
}

// Starting values, tuned at the prototype review.
export const GEOMETRY = {
  // The main Hub's radius.
  hubRadius: 28,
  nodeRadius: 9,
  // Centre-to-centre gap between neighbouring Nodes, along and across a row.
  pitch: 26,
  // How far from the Hub the first row of a Lane's Nodes sits.
  firstRow: 70,
  // How far either side of its angle a Lane's Nodes may spread. A Lane owns
  // 360 / 9 = 40 degrees, so this leaves a 4 degree margin between Lanes.
  halfWedge: 18,
  // Each generation of subagent is drawn at this fraction of its parent's size.
  childScale: 0.6,
  // Clear space kept between one Hub's drawing and the next.
  gap: 40,
  // Reach is rounded up to a multiple of this (times the Hub's scale) when
  // placing subagents. Bigger means subagents move less often, but sit farther.
  reachStep: 200,
  // A Hub's drawing reaches past its farthest Node by its outer ring and the
  // badges on it: about this many Hub radii, and never less than `ringReach`
  // Hub radii from its centre (svg.ts's `ringGap` and `ringMin`, plus a badge).
  ringRoom: 2.2,
  ringReach: 7.6,
  // Scatter: each Node is pushed out along its Lane by up to this many
  // pitches past its row, and sideways by up to half `scatterAcross` of a
  // pitch either way, by its key, so Nodes do not line up. 0 keeps the rows.
  scatter: 0,
  scatterAcross: 0.7,
  // A scattered Node is kept at least this share of a pitch from every Node
  // placed before it on its Lane, stepping farther out until it is.
  clearance: 0.85,
  // However wide a Lane's slice of the circle grows, its Nodes spread at most
  // this far either side of its angle, in degrees.
  maxHalfWedge: 50,
}

// A number in [-0.5, 0.5) that depends only on the key (FNV-1a): the same
// Node is always scattered the same way, so it never shimmers.
function jitter(key: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  // FNV alone barely moves the high bits for keys that differ at the end
  // ("src/a.ts", "src/b.ts"); murmur3's finaliser spreads every bit.
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x85ebca6b)
  hash ^= hash >>> 13
  hash = Math.imul(hash, 0xc2b2ae35)
  hash ^= hash >>> 16
  return (hash >>> 0) / 0x1_0000_0000 - 0.5
}

// The even fan: every Lane's slice the same width, in degrees.
export const EVEN_WIDTHS: readonly number[] = LANES.map(() => 360 / LANES.length)

// Where each Lane points, given each slice's width (in LANES order, clockwise):
// the slices laid side by side, then the whole fan turned so the Lanes sit as
// near their even angles as they can. Even widths give the even angles.
export function anglesOf(widths: readonly number[]): number[] {
  const total = widths.reduce((sum, width) => sum + Math.max(0, width), 0)
  const shares = total > 0 ? widths.map(width => (Math.max(0, width) * 360) / total) : [...EVEN_WIDTHS]
  let start = 0
  const centres = shares.map(width => {
    const centre = start + width / 2
    start += width
    return centre
  })
  let sumX = 0
  let sumY = 0
  centres.forEach((centre, index) => {
    const off = ((laneAngle(index) - centre) * Math.PI) / 180
    sumX += Math.cos(off)
    sumY += Math.sin(off)
  })
  const turn = (Math.atan2(sumY, sumX) * 180) / Math.PI

  return centres.map(centre => centre + turn)
}

// How far either side of its angle a Lane of `width` degrees spreads its
// Nodes: the slice less the margin the even fan keeps, within the cap.
function halfWedgeOf(width: number): number {
  const margin = 360 / LANES.length / 2 - GEOMETRY.halfWedge
  return Math.min(GEOMETRY.maxHalfWedge, Math.max(4, width / 2 - margin))
}

// Every size in the drawing, for a Hub drawn at `scale` times the main Hub.
function sizes(scale: number) {
  return {
    hub: GEOMETRY.hubRadius * scale,
    node: GEOMETRY.nodeRadius * scale,
    pitch: GEOMETRY.pitch * scale,
    firstRow: GEOMETRY.firstRow * scale,
  }
}
type Sizes = ReturnType<typeof sizes>

// Each Lane owns the same slice of the circle, in LANES order, clockwise from
// straight up. The angle depends on nothing in the data, so it never moves.
const laneAngle = (index: number): number => -90 + index * (360 / LANES.length)

// How many Nodes fit side by side in the row `away` from the Hub: as many as
// the wedge is wide at that distance, and always at least one.
function rowCapacity(away: number, size: Sizes, halfWedge: number): number {
  const room = away * Math.tan((halfWedge * Math.PI) / 180) - size.node
  return room <= 0 ? 1 : Math.floor((2 * room) / size.pitch) + 1
}

// Fill the wedge row by row, nearest the Hub first, each row centred on the
// Lane's angle, then scatter each Node off its slot by its key, clear of the
// Nodes before it. Where a Node goes depends only on its place in the list,
// its key and the wedge, so appending a Node never moves the ones before it.
// The Hub is at the origin.
function packLane(
  nodes: NodeView[],
  merged: number,
  angle: number,
  size: Sizes,
  halfWedge = GEOMETRY.halfWedge,
): Pick<PlacedLane, 'nodes' | 'mergedAt' | 'end' | 'labelAt'> {
  const radians = (angle * Math.PI) / 180
  const along = { x: Math.cos(radians), y: Math.sin(radians) }
  const across = { x: -along.y, y: along.x }
  const placed: PlacedNode[] = []
  const outward = Math.max(0, GEOMETRY.scatter) * size.pitch
  const sideways = outward > 0 ? Math.max(0, GEOMETRY.scatterAcross) * size.pitch : 0
  const clear = GEOMETRY.clearance * size.pitch
  // How far out the farthest Node ended up, past any scatter.
  let farthest = 0

  let row = 0
  for (; placed.length < nodes.length; row++) {
    const away = size.firstRow + row * size.pitch
    const capacity = rowCapacity(away, size, halfWedge)
    const inRow = Math.min(capacity, nodes.length - placed.length)
    for (let slot = 0; slot < inRow; slot++) {
      // Slots are spaced for a full row, not for the Nodes in it now, so a
      // Node already drawn stays put when a neighbour arrives beside it.
      const node = nodes[placed.length] as NodeView
      const side = (slot - (capacity - 1) / 2) * size.pitch + jitter(`${node.key}\u0000across`) * sideways
      let out = away + (jitter(node.key) + 0.5) * outward
      const at = () => ({ x: out * along.x + side * across.x, y: out * along.y + side * across.y })
      // Step outward until clear of every Node already placed on this Lane.
      for (let tries = 0; tries < 64; tries++) {
        const here = at()
        if (!placed.some(other => Math.hypot(other.x - here.x, other.y - here.y) < clear)) break
        out += clear / 3
      }
      farthest = Math.max(farthest, out)
      placed.push({ ...node, ...at(), r: size.node })
    }
  }

  // `row` is now the first empty row: the marker goes there (or one pitch past
  // the farthest scattered Node, if that is farther), and the Strand ends at
  // the marker or, without one, at the farthest Node (the first row if the
  // Lane is empty).
  const markerAway = Math.max(size.firstRow + row * size.pitch, farthest + size.pitch)
  const endAway = merged > 0 ? markerAway : Math.max(size.firstRow, farthest)
  // A Node's label hangs about three Node radii below it, so a Lane that has
  // Nodes or a marker at its end keeps its name that much farther out.
  const isBusy = placed.length > 0 || merged > 0
  const labelAway = endAway + size.hub * 0.9 + (isBusy ? size.node * 3 : 0)
  return {
    labelAt: { x: labelAway * along.x, y: labelAway * along.y },
    nodes: placed,
    mergedAt:
      merged > 0
        ? { x: markerAway * along.x, y: markerAway * along.y, r: size.node }
        : null,
    end: { x: endAway * along.x, y: endAway * along.y },
  }
}

// One Hub and its own Lanes, with the Hub at the origin. `widths` are its
// Lanes' slices in degrees (see fan.ts); left out, the even fan.
function placeOwn(view: HubView, size: Sizes, widths?: readonly number[]): PlacedHub {
  const fair = widths !== undefined && widths.length === view.lanes.length
  const angles = fair ? anglesOf(widths) : null
  return {
    id: view.id,
    parent: view.parent,
    opacity: view.opacity,
    x: 0,
    y: 0,
    r: size.hub,
    lanes: view.lanes.map((lane, index) => {
      const angle = angles?.[index] ?? laneAngle(index)
      const half = fair ? halfWedgeOf(widths[index] ?? 0) : GEOMETRY.halfWedge
      return {
        lane: lane.lane,
        angle,
        ...packLane(lane.nodes, lane.merged, angle, size, half),
        merged: lane.merged,
      }
    }),
  }
}

// How far the Hub's own drawing reaches from its centre: the Hub itself, the
// shortest Strand, the farthest Node and the "+N more" marker, and the outer
// ring with its badges past them.
function reachOf(hub: PlacedHub, size: Sizes): number {
  let reach = Math.max(hub.r, size.firstRow)
  for (const lane of hub.lanes) {
    for (const circle of [...lane.nodes, ...(lane.mergedAt ? [lane.mergedAt] : [])]) {
      reach = Math.max(reach, Math.hypot(circle.x, circle.y) + circle.r)
    }
  }

  return Math.max(reach + hub.r * GEOMETRY.ringRoom, hub.r * GEOMETRY.ringReach)
}

// A Hub and everything on its Lanes, moved together.
export function shift(hub: PlacedHub, dx: number, dy: number): PlacedHub {
  const move = <T extends Point>(one: T): T => ({ ...one, x: one.x + dx, y: one.y + dy })

  return {
    ...move(hub),
    lanes: hub.lanes.map(lane => ({
      ...lane,
      nodes: lane.nodes.map(move),
      mergedAt: lane.mergedAt ? move(lane.mergedAt) : null,
      end: move(lane.end),
      labelAt: move(lane.labelAt),
    })),
  }
}

// A Hub and everything on its Lanes, scaled by `k` about `about`: the Hub, its
// Nodes and its Strands all come nearer `about` and shrink, nothing else moves.
export function scaleAbout(hub: PlacedHub, k: number, about: Point): PlacedHub {
  const at = <T extends Point>(one: T): T => ({ ...one, x: about.x + (one.x - about.x) * k, y: about.y + (one.y - about.y) * k })
  const sized = <T extends Point & { r: number }>(one: T): T => ({ ...at(one), r: one.r * k })

  return {
    ...sized(hub),
    lanes: hub.lanes.map(lane => ({
      ...lane,
      nodes: lane.nodes.map(sized),
      mergedAt: lane.mergedAt ? sized(lane.mergedAt) : null,
      end: at(lane.end),
      labelAt: at(lane.labelAt),
    })),
  }
}

// A box around a Hub's centre, on the floor: how far its drawing reaches
// left, right, up (negative) and down.
type Extent = { left: number; right: number; top: number; bottom: number }

type Built = {
  // This Hub first, then every Hub below it, with this Hub at the origin.
  hubs: PlacedHub[]
  // The box that holds all of `hubs`.
  extent: Extent
}

// Draw a Hub and the subagents below it. They open downward, in rows under
// the Hub's own drawing: side by side while a row is no wider than the Hub
// (one always fits), then a new row below. So the drawing grows taller, not
// wider, and is not scaled down to make room.
function build(
  view: HubView,
  depth: number,
  childrenOf: Map<string, HubView[]>,
  fans: ReadonlyMap<string, readonly number[]>,
): Built {
  const size = sizes(GEOMETRY.childScale ** depth)
  const own = placeOwn(view, size, fans.get(view.id))
  // Reaches are rounded up to whole steps, so a subagent's Hub only moves when
  // its parent's drawing grows past a step, not each time a Node is added.
  const step = GEOMETRY.reachStep * GEOMETRY.childScale ** depth
  const drawnReach = reachOf(own, size)
  const reach = Math.ceil(drawnReach / step) * step
  const hubs = [own]
  const extent: Extent = { left: -reach, right: reach, top: -reach, bottom: reach }
  const children = (childrenOf.get(view.id) ?? []).map(child => build(child, depth + 1, childrenOf, fans))
  const widthOf = (built: Built): number => built.extent.right - built.extent.left

  let rowTop = reach + GEOMETRY.gap
  for (let first = 0; first < children.length; ) {
    // As many as fit in the width the Hub itself draws (not its rounded
    // reach), and at least one.
    let end = first + 1
    let width = widthOf(children[first]!)
    while (end < children.length && width + GEOMETRY.gap + widthOf(children[end]!) <= 2 * drawnReach) {
      width += GEOMETRY.gap + widthOf(children[end]!)
      end++
    }
    // The row is centred under the Hub, tops level.
    let x = -width / 2
    let height = 0
    for (const child of children.slice(first, end)) {
      const dx = x - child.extent.left
      const dy = rowTop - child.extent.top
      hubs.push(...child.hubs.map(hub => shift(hub, dx, dy)))
      extent.left = Math.min(extent.left, x)
      extent.right = Math.max(extent.right, x + widthOf(child))
      height = Math.max(height, child.extent.bottom - child.extent.top)
      x += widthOf(child) + GEOMETRY.gap
    }
    extent.bottom = rowTop + height
    rowTop += height + GEOMETRY.gap
    first = end
  }

  return { hubs, extent }
}

// The parent each Hub is drawn under. A Snapshot can name a parent that is no
// longer there (it faded out first), a Hub as its own parent, or a loop; none
// of that may stop a Hub being drawn. Such Hubs hang off the main Hub, or off
// nothing if there is no main Hub.
function parentsOf(hubs: HubView[]): Map<string, string | null> {
  const byId = new Map(hubs.map(hub => [hub.id, hub]))
  const fallback = (id: string): string | null =>
    id !== 'main' && byId.has('main') ? 'main' : null
  const parents = new Map<string, string | null>()

  for (const hub of hubs) {
    let parent = hub.parent
    // Walk up from the claimed parent: a repeat before reaching the top is a loop.
    const seen = new Set([hub.id])
    for (let up = parent; up !== null && byId.has(up); up = byId.get(up)?.parent ?? null) {
      if (seen.has(up)) {
        parent = null
        break
      }
      seen.add(up)
    }
    parents.set(hub.id, parent !== null && byId.has(parent) ? parent : fallback(hub.id))
  }

  return parents
}

// `fans` gives a Hub's Lane widths by Hub id (see fan.ts); a Hub without one
// gets the even fan.
export function layout(snapshot: Snapshot, fans: ReadonlyMap<string, readonly number[]> = new Map()): Layout {
  const parents = parentsOf(snapshot.hubs)
  const childrenOf = new Map<string, HubView[]>()
  const roots: HubView[] = []
  for (const hub of snapshot.hubs) {
    const parent = parents.get(hub.id) ?? null
    if (parent === null) roots.push(hub)
    else childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), hub])
  }

  // The first root is at the origin; any others stand beside it along x.
  const hubs: PlacedHub[] = []
  let edge = 0
  for (const [index, root] of roots.entries()) {
    const built = build(root, 0, childrenOf, fans)
    const at = index === 0 ? 0 : edge + GEOMETRY.gap - built.extent.left
    hubs.push(
      ...built.hubs.map(hub => ({
        ...shift(hub, at, 0),
        parent: parents.get(hub.id) ?? null,
      })),
    )
    edge = at + built.extent.right
  }

  return { hubs, bounds: boundsOf(hubs) }
}

// The smallest box holding every Hub, Node, "+N more" marker and Strand end.
function boundsOf(hubs: PlacedHub[]): Bounds {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const include = (x: number, y: number, r: number): void => {
    bounds.minX = Math.min(bounds.minX, x - r)
    bounds.minY = Math.min(bounds.minY, y - r)
    bounds.maxX = Math.max(bounds.maxX, x + r)
    bounds.maxY = Math.max(bounds.maxY, y + r)
  }

  for (const hub of hubs) {
    include(hub.x, hub.y, hub.r)
    for (const lane of hub.lanes) {
      include(lane.end.x, lane.end.y, 0)
      // A Lane's name is up to about 11 characters wide: room for half of it
      // either side of where it is centred.
      include(lane.labelAt.x, lane.labelAt.y, hub.r * 1.3)
      for (const circle of [...lane.nodes, ...(lane.mergedAt ? [lane.mergedAt] : [])]) {
        include(circle.x, circle.y, circle.r)
      }
    }
  }

  return hubs.length === 0 ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : bounds
}

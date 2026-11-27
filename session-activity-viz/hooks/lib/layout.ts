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
  // How far a subagent Hub sits to the side of its parent's Agents line, as a
  // fraction of its own reach. At 0.25 it stays inside the Agents slice.
  sway: 0.25,
  // Reach is rounded up to a multiple of this (times the Hub's scale) when
  // placing subagents. Bigger means subagents move less often, but sit farther.
  reachStep: 200,
}

const TAN_HALF_WEDGE = Math.tan((GEOMETRY.halfWedge * Math.PI) / 180)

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
function rowCapacity(away: number, size: Sizes): number {
  const room = away * TAN_HALF_WEDGE - size.node
  return room <= 0 ? 1 : Math.floor((2 * room) / size.pitch) + 1
}

// Fill the wedge row by row, nearest the Hub first, each row centred on the
// Lane's angle. Where a Node goes depends only on its place in the list, so
// appending a Node never moves the ones before it. The Hub is at the origin.
function packLane(
  nodes: NodeView[],
  merged: number,
  angle: number,
  size: Sizes,
): Pick<PlacedLane, 'nodes' | 'mergedAt' | 'end' | 'labelAt'> {
  const radians = (angle * Math.PI) / 180
  const along = { x: Math.cos(radians), y: Math.sin(radians) }
  const across = { x: -along.y, y: along.x }
  const placed: PlacedNode[] = []

  let row = 0
  for (; placed.length < nodes.length; row++) {
    const away = size.firstRow + row * size.pitch
    const capacity = rowCapacity(away, size)
    const inRow = Math.min(capacity, nodes.length - placed.length)
    for (let slot = 0; slot < inRow; slot++) {
      // Slots are spaced for a full row, not for the Nodes in it now, so a
      // Node already drawn stays put when a neighbour arrives beside it.
      const side = (slot - (capacity - 1) / 2) * size.pitch
      placed.push({
        ...(nodes[placed.length] as NodeView),
        x: away * along.x + side * across.x,
        y: away * along.y + side * across.y,
        r: size.node,
      })
    }
  }

  // `row` is now the first empty row: the marker goes there, and the Strand
  // ends at the marker or, without one, at the last row used (the first row
  // if the Lane is empty).
  const markerAway = size.firstRow + row * size.pitch
  const endAway = merged > 0 ? markerAway : size.firstRow + Math.max(0, row - 1) * size.pitch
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

// One Hub and its own Lanes, with the Hub at the origin.
function placeOwn(view: HubView, size: Sizes): PlacedHub {
  return {
    id: view.id,
    parent: view.parent,
    opacity: view.opacity,
    x: 0,
    y: 0,
    r: size.hub,
    lanes: view.lanes.map((lane, index) => ({
      lane: lane.lane,
      angle: laneAngle(index),
      ...packLane(lane.nodes, lane.merged, laneAngle(index), size),
      merged: lane.merged,
    })),
  }
}

// How far the Hub's own drawing reaches from its centre: the Hub itself, the
// shortest Strand, the farthest Node and the "+N more" marker.
function reachOf(hub: PlacedHub, size: Sizes): number {
  let reach = Math.max(hub.r, size.firstRow)
  for (const lane of hub.lanes) {
    for (const circle of [...lane.nodes, ...(lane.mergedAt ? [lane.mergedAt] : [])]) {
      reach = Math.max(reach, Math.hypot(circle.x, circle.y) + circle.r)
    }
  }

  return reach
}

function shift(hub: PlacedHub, dx: number, dy: number): PlacedHub {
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

type Built = {
  // This Hub first, then every Hub below it, with this Hub at the origin.
  hubs: PlacedHub[]
  // A circle around the origin that holds all of `hubs`.
  reach: number
}

const AGENTS_ANGLE = laneAngle(LANES.indexOf('Agents'))

// Draw a Hub and the subagents below it. Each subagent's whole drawing goes
// past everything the Hub itself draws, along the Agents direction.
function build(
  view: HubView,
  depth: number,
  childrenOf: Map<string, HubView[]>,
): Built {
  const size = sizes(GEOMETRY.childScale ** depth)
  const own = placeOwn(view, size)
  // Reaches are rounded up to whole steps, so a subagent's Hub only moves when
  // its parent's drawing grows past a step, not each time a Node is added.
  const step = GEOMETRY.reachStep * GEOMETRY.childScale ** depth
  const roundUp = (value: number): number => Math.ceil(value / step) * step
  const ownReach = roundUp(reachOf(own, size))
  const radians = (AGENTS_ANGLE * Math.PI) / 180
  const hubs = [own]
  let reach = ownReach
  // Where the next subagent's drawing may begin, measured along the direction.
  let free = ownReach + GEOMETRY.gap

  for (const [index, child] of (childrenOf.get(view.id) ?? []).entries()) {
    const below = build(child, depth + 1, childrenOf)
    const away = free + below.reach
    // Alternate sides of the Agents line, so subagents sit beside the Strand.
    // Moving sideways only takes drawings farther apart, never closer.
    const aside = (index % 2 === 0 ? 1 : -1) * GEOMETRY.sway * below.reach
    const dx = away * Math.cos(radians) - aside * Math.sin(radians)
    const dy = away * Math.sin(radians) + aside * Math.cos(radians)
    hubs.push(...below.hubs.map(hub => shift(hub, dx, dy)))
    free = away + below.reach + GEOMETRY.gap
    reach = Math.max(reach, Math.hypot(dx, dy) + below.reach)
  }

  return { hubs, reach: roundUp(reach) }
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

export function layout(snapshot: Snapshot): Layout {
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
    const built = build(root, 0, childrenOf)
    const at = index === 0 ? 0 : edge + GEOMETRY.gap + built.reach
    hubs.push(
      ...built.hubs.map(hub => ({
        ...shift(hub, at, 0),
        parent: parents.get(hub.id) ?? null,
      })),
    )
    edge = at + built.reach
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

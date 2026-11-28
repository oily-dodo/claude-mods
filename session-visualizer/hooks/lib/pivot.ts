import { shift } from './layout'
import type { Layout, PlacedHub, Point } from './layout'

// The pivot: a Hub slides off the middle of its outer ring, away from where
// its Nodes crowd, so the busy side has room and the ring can be smaller. It
// moves only once the pull is worth moving for; the drawing slides it there
// (see tween.ts).

export type PivotTuning = {
  // How many Nodes' worth of weight the Hub itself has. More holds it nearer
  // the middle; a Hub with few Nodes barely moves.
  hubWeight: number
  // The farthest it may slide, as a share of its farthest Node's distance.
  maxShift: number
  // It moves once where it should be is this far (in Hub radii) from where
  // it is, so a Node more or less does not nudge it.
  deadZone: number
}

// Where a Hub should sit, relative to where the layout put it (the ring's
// centre): opposite the centroid of its Nodes, the Hub counted among them at
// `hubWeight`, so the weight of the drawing is centred in the ring.
export function pivotTarget(hub: PlacedHub, tune: PivotTuning): Point {
  const nodes = hub.lanes.flatMap(lane => lane.nodes)
  if (nodes.length === 0) return { x: 0, y: 0 }

  let sumX = 0
  let sumY = 0
  let reach = 0
  for (const node of nodes) {
    const dx = node.x - hub.x
    const dy = node.y - hub.y
    sumX += dx
    sumY += dy
    reach = Math.max(reach, Math.hypot(dx, dy))
  }
  const total = nodes.length + Math.max(0, tune.hubWeight)
  const x = -sumX / total
  const y = -sumY / total
  const length = Math.hypot(x, y)
  const cap = reach * tune.maxShift

  return length > cap && length > 0 ? { x: (x * cap) / length, y: (y * cap) / length } : { x, y }
}

// Where the Hub is put: where it was, unless `target` is past the dead zone,
// then the target. A Hub seen for the first time starts at its target.
export function holdPivot(was: Point | undefined, target: Point, radius: number, tune: PivotTuning): Point {
  if (was === undefined) return target
  return Math.hypot(target.x - was.x, target.y - was.y) <= tune.deadZone * radius ? was : target
}

// Moves the Hubs that have one to their pivot; the ring stays centred where
// the layout put each Hub.
export function applyPivot(drawn: Layout, pivots: ReadonlyMap<string, Point>): Layout {
  return {
    ...drawn,
    hubs: drawn.hubs.map(hub => {
      const by = pivots.get(hub.id)
      if (by === undefined || (by.x === 0 && by.y === 0)) return hub
      return { ...shift(hub, by.x, by.y), ring: { x: hub.x, y: hub.y } }
    }),
  }
}

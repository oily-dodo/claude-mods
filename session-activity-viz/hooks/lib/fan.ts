// The fan: how much of the circle each Lane gets. A crowded Lane (Files,
// Shell) widens and the quiet ones close up beside each other, so the busy
// side has room to spread. The widths change only once the change is worth
// making; the drawing slides each Node to its new place (see tween.ts).

export type FanTuning = {
  // 0 keeps the even fan; 1 sizes the slices by use alone.
  strength: number
  // No Lane's slice is ever narrower than this, in degrees, so a quiet Lane
  // keeps room for its badge.
  minWidth: number
  // Use is counted as (Nodes + merged) to this power: under 1, a Lane twice
  // as busy gets less than twice the room.
  power: number
  // The widths change once one is this many degrees off.
  deadZone: number
}

// Each Lane's slice, in degrees, in the order given: the even fan blended
// with slices sized by use, by `strength`, and none under `minWidth`.
export function fanTarget(lanes: readonly { nodes: readonly unknown[]; merged: number }[], tune: FanTuning): number[] {
  const count = lanes.length
  if (count === 0) return []
  const even = 360 / count
  const floor = Math.min(Math.max(0, tune.minWidth), even)
  const weights = lanes.map(lane => (lane.nodes.length + Math.max(0, lane.merged)) ** tune.power)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (total === 0) return lanes.map(() => even)

  const spare = 360 - floor * count
  const strength = Math.min(1, Math.max(0, tune.strength))
  return weights.map(weight => even * (1 - strength) + (floor + (spare * weight) / total) * strength)
}

// The widths drawn: the ones before, unless one of `target` is past the dead
// zone from them, then the target. A Hub seen for the first time, or one whose
// Lanes changed, starts at its target.
export function holdFan(was: readonly number[] | undefined, target: number[], tune: FanTuning): number[] {
  if (was === undefined || was.length !== target.length) return target
  const off = Math.max(0, ...target.map((width, i) => Math.abs(width - (was[i] ?? width))))
  return off <= tune.deadZone ? [...was] : target
}

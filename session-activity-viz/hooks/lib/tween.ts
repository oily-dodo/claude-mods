// Motion inside the drawing. Each new SVG loads in a fresh frame, so motion
// made by redrawing is stepped at the redraw rate and jolts at every swap.
// Instead, a frame draws each thing where it ends up and carries its own
// slide there (a CSS or SMIL animation), timed from where the frames before
// it left that thing. The browser plays it at its own frame rate, and a new
// frame takes over mid-slide exactly where the old one was.

// The curve every slide follows, as CSS `cubic-bezier` and SMIL `keySplines`
// take it: quick off the mark, settling gently.
export const EASE = [0.33, 1, 0.68, 1] as const

const curve = (t: number, a: number, b: number): number =>
  3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t

// How far along a slide is (0 to 1) at `share` of its time, as the browser
// draws it: the bezier's x solved for `share`, then its y.
export function easeAt(share: number): number {
  if (!(share > 0)) return 0
  if (share >= 1) return 1
  const [x1, y1, x2, y2] = EASE
  let lo = 0
  let hi = 1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (curve(mid, x1, x2) < share) lo = mid
    else hi = mid
  }

  return curve((lo + hi) / 2, y1, y2)
}

// One thing's slide: from `from` to `to` (any list of numbers: a point, a
// line's ends, every point of a ring), starting at `start`, lasting `dur` ms.
export type Tween = { from: number[]; to: number[]; start: number; dur: number }

// What a frame draws for one thing: start at `from`, `delay` ms from the
// frame's start (zero or less: a slide already under way), for `dur` ms.
export type Anim = { from: number[]; delay: number; dur: number }

export type MotionTuning = {
  // How long a slide takes.
  durMs: number
  // A change smaller than this, in drawing units, is not slid.
  minMove: number
}

// Where a slide has got to at `at`.
export function valueAt(tween: Tween, at: number): number[] {
  const share = tween.dur <= 0 ? 1 : easeAt((at - tween.start) / tween.dur)
  return tween.to.map((to, i) => {
    const from = tween.from[i] ?? to
    return from + (to - from) * share
  })
}

const isNear = (a: readonly number[], b: readonly number[], within: number): boolean =>
  a.length === b.length && a.every((value, i) => Math.abs(value - (b[i] ?? value)) <= within)

export type Motion = {
  // Called once for each thing the frame draws, with where it ends up; says
  // how the frame slides it there, or null to draw it in place.
  animate: (key: string, to: readonly number[]) => Anim | null
  // Every thing this frame drew, for the next frame to carry on from.
  tweens: Map<string, Tween>
}

// The slides for a frame that will be on screen from `at`, carrying on from
// `was`, the slides of the frame before. A thing seen for the first time is
// drawn in place; one that moved slides from wherever it is at `at`, even
// mid-slide; one that has not keeps the slide it is on. Things not drawn
// this frame are forgotten.
export function createMotion(was: ReadonlyMap<string, Tween>, at: number, tune: MotionTuning): Motion {
  const tweens = new Map<string, Tween>()
  const still = (to: readonly number[]): Tween => ({ from: [...to], to: [...to], start: at, dur: 0 })

  const animate = (key: string, to: readonly number[]): Anim | null => {
    const old = was.get(key)
    let tween: Tween
    if (old === undefined || old.to.length !== to.length) tween = still(to)
    else if (isNear(old.to, to, tune.minMove)) tween = { ...old, to: [...to] }
    else {
      const from = valueAt(old, at)
      tween = isNear(from, to, tune.minMove) ? still(to) : { from, to: [...to], start: at, dur: tune.durMs }
    }
    tweens.set(key, tween)

    if (at >= tween.start + tween.dur || isNear(tween.from, tween.to, tune.minMove)) return null
    return { from: tween.from, delay: tween.start - at, dur: tween.dur }
  }

  return { animate, tweens }
}

import type { Lane } from './types'

// A Pulse the session has asked for: it travels along a Strand between a Hub
// and a Node, outbound when an Activity starts and inbound when it finishes.
export type PulseRequest = {
  // The Activity's id; an outbound and its inbound share it.
  id: string
  hub: string
  lane: Lane
  key: string
  direction: 'out' | 'in'
  failed: boolean
}

// A Pulse that has been drawn at least once, and when it started (in the same
// milliseconds `play` is given).
type Started = PulseRequest & { startedAt: number }

// Plain data, so it can be kept in `$.state`.
export type PulseState = {
  waiting: PulseRequest[]
  playing: Started[]
  // How many Pulses were dropped over the cap, in total.
  dropped: number
}

export type PlayingPulse = PulseRequest & {
  // Milliseconds from the moment of this draw: 0 starts now, negative is
  // already under way, positive is still to start.
  begin: number
  dur: number
}

export const PULSE = {
  // Each way, outbound and inbound alike.
  travelMs: 500,
  // Most Pulses playing at once, which keeps the SVG well under its size limit.
  maxPlaying: 120,
}

export function createPulses(): PulseState {
  return { waiting: [], playing: [], dropped: 0 }
}

export function request(state: PulseState, pulse: PulseRequest): PulseState {
  return { ...state, waiting: [...state.waiting, pulse] }
}

// Called at each draw. A Pulse seen for the first time starts now, at the Hub,
// however long ago it was asked for: it is never fast-forwarded. One already
// playing carries on from where it is, which is what a negative `begin` makes
// the SVG do after a redraw, so nothing restarts. One that has landed is gone.
export function play(
  state: PulseState,
  now: number,
): { state: PulseState; frame: PlayingPulse[]; started: PlayingPulse[] } {
  const all = state.playing.filter(pulse => now < pulse.startedAt + PULSE.travelMs)
  const fresh = new Set<Started>()
  let dropped = state.dropped
  for (const pulse of state.waiting) {
    // Past the cap a Pulse is dropped, not queued: a queue would make every
    // later Pulse late. The count is kept so the Viz can say how many.
    if (all.length >= PULSE.maxPlaying) {
      dropped++
      continue
    }
    // The way back begins at the Node, so it leaves only once the way out has
    // arrived there. With no outbound still playing it can leave at once.
    const outbound =
      pulse.direction === 'in'
        ? all.find(other => other.id === pulse.id && other.direction === 'out')
        : undefined
    const startedAt = outbound ? Math.max(now, outbound.startedAt + PULSE.travelMs) : now
    const started = { ...pulse, startedAt }
    fresh.add(started)
    all.push(started)
  }
  const playing = all.filter(pulse => now < pulse.startedAt + PULSE.travelMs)
  const toFrame = ({ startedAt, ...pulse }: Started): PlayingPulse => ({
    ...pulse,
    begin: startedAt - now,
    dur: PULSE.travelMs,
  })

  return {
    state: { waiting: [], playing, dropped },
    frame: playing.map(toFrame),
    // Only the Pulses that started at this draw: drawn once, in a layer of
    // their own that is never redrawn, so nothing can restart them.
    started: playing.filter(pulse => fresh.has(pulse)).map(toFrame),
  }
}

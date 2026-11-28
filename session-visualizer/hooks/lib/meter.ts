// The self-meter behind `/session-viz stats`: how long the mod's own handlers take, and
// how often Activities arrive and the pane is redrawn. Plain data, but kept in
// a module variable rather than `$.state`: it measures this copy of the code,
// and writing it on every Activity would cost more than it measures.

export const METER = {
  // Handler times kept for the p95: the most recent this many.
  samples: 512,
  // The window the per-second rates are averaged over.
  windowMs: 5_000,
}

export type Meter = {
  // A ring of the latest handler times, in milliseconds.
  handlerMs: number[]
  nextSample: number
  // Timestamps within the last `windowMs`, oldest first.
  events: number[]
  redraws: number[]
  // The most seen within any one second since the meter was reset.
  peakEventsPerSecond: number
  peakRedrawsPerSecond: number
  totalEvents: number
  totalRedraws: number
  startedAt: number
}

export function createMeter(now: number): Meter {
  return {
    handlerMs: [],
    nextSample: 0,
    events: [],
    redraws: [],
    peakEventsPerSecond: 0,
    peakRedrawsPerSecond: 0,
    totalEvents: 0,
    totalRedraws: 0,
    startedAt: now,
  }
}

export function noteHandler(meter: Meter, ms: number): void {
  if (meter.handlerMs.length < METER.samples) meter.handlerMs.push(ms)
  else meter.handlerMs[meter.nextSample] = ms
  meter.nextSample = (meter.nextSample + 1) % METER.samples
}

// Adds a timestamp and drops the ones that left the window. Returns how many
// fall within the last second, the newest included.
function stamp(times: number[], now: number): number {
  times.push(now)
  while (times.length > 0 && times[0]! < now - METER.windowMs) times.shift()
  let lastSecond = 0
  for (let i = times.length - 1; i >= 0 && times[i]! > now - 1_000; i--) lastSecond++

  return lastSecond
}

export function noteEvent(meter: Meter, now: number): void {
  meter.totalEvents++
  meter.peakEventsPerSecond = Math.max(meter.peakEventsPerSecond, stamp(meter.events, now))
}

export function noteRedraw(meter: Meter, now: number): void {
  meter.totalRedraws++
  meter.peakRedrawsPerSecond = Math.max(
    meter.peakRedrawsPerSecond,
    stamp(meter.redraws, now),
  )
}

// The 95th percentile of the kept handler times, or null with none yet.
export function p95(meter: Meter): number | null {
  if (meter.handlerMs.length === 0) return null
  const sorted = [...meter.handlerMs].sort((a, b) => a - b)

  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!
}

// The average rate over the window, or over the time since the reset when
// that is shorter, so a fresh meter does not under-report.
export function perSecond(times: readonly number[], now: number, startedAt: number): number {
  const span = Math.min(METER.windowMs, Math.max(1, now - startedAt))
  const recent = times.filter(time => time > now - span).length

  return (recent * 1_000) / span
}

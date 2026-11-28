// How long the session's hooks take, for the Hooks Lane and the two lists
// under the call table. Pure: the wiring times `await next(e)` and hands the
// numbers here. Nothing in this file touches the engine.

// A settings hook with no `timeout` of its own is taken to run for this long
// before the engine gives up on it. A GUESS, not read from the engine.
export const DEFAULT_TIMEOUT_MS = 60_000

// Runs kept in the "worst runs" list.
export const WORST_ROWS = 5

export type Outcome = 'ok' | 'blocked' | 'timeout'

// What the engine is configured to run for one event.
export type EventLimit = {
  // The shortest timeout configured for the event; null when none is.
  limitMs: number | null
  // The hooks configured for it, as candidates for whatever was slow.
  hooks: string[]
}
export type Limits = Record<string, EventLimit>

export type HookRun = {
  id: string
  at: number
  event: string
  // The tool the event was for, or "turn".
  forWhat: string
  ms: number
  limitMs: number | null
  outcome: Outcome
}

export type EventStats = {
  runs: number
  slowestMs: number
  totalMs: number
  timeouts: number
  lastMs: number
  lastAt: number
  lastLimitMs: number | null
  lastOutcome: Outcome
}

// The whole record: plain data, kept in `$.state`.
export type HookBook = {
  events: Record<string, EventStats>
  worst: HookRun[]
}

export const createBook = (): HookBook => ({ events: {}, worst: [] })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// Reads the `hooks` key of settings.json:
// `{ PreToolUse: [{ matcher, hooks: [{ type, command, timeout }] }] }`, with
// `timeout` in seconds. Any other shape is skipped; this never throws.
export function limitsFrom(settings: unknown): Limits {
  const limits: Limits = {}
  if (!isRecord(settings)) return limits

  for (const [event, groups] of Object.entries(settings)) {
    if (!Array.isArray(groups)) continue
    const hooks: string[] = []
    let limitMs: number | null = null
    for (const group of groups) {
      if (!isRecord(group) || !Array.isArray(group.hooks)) continue
      for (const hook of group.hooks) {
        if (!isRecord(hook)) continue
        const seconds = typeof hook.timeout === 'number' && hook.timeout > 0 ? hook.timeout : null
        const ms = seconds === null ? DEFAULT_TIMEOUT_MS : seconds * 1_000
        limitMs = limitMs === null ? ms : Math.min(limitMs, ms)
        hooks.push(
          typeof hook.command === 'string' && hook.command !== ''
            ? hook.command
            : typeof hook.type === 'string'
              ? hook.type
              : 'hook',
        )
      }
    }
    if (hooks.length > 0) limits[event] = { limitMs, hooks }
  }

  return limits
}

// How a run went. One that reached the shortest limit counts as timed out,
// whatever it returned; a block or deny is "blocked".
export function outcomeOf(result: unknown, ms: number, limitMs: number | null): Outcome {
  if (limitMs !== null && ms >= limitMs) return 'timeout'
  if (isRecord(result)) {
    if (result.block !== undefined || result.deny !== undefined || result.preventContinuation === true) return 'blocked'
  }

  return 'ok'
}

// How near a run came to its limit: 0 (instant) to 1 (at it or past it).
export const heatOf = (ms: number, limitMs: number | null): number | null =>
  limitMs === null ? null : Math.min(1, Math.max(0, ms / limitMs))

// What a hook event was for: the tool, or the turn.
export function forWhat(event: unknown): string {
  if (!isRecord(event)) return 'turn'
  for (const key of ['tool_name', 'tool']) {
    const value = event[key]
    if (typeof value === 'string' && value !== '') return value
  }

  return 'turn'
}

// Timed-out runs first, then the slowest.
const worse = (a: HookRun, b: HookRun): number =>
  Number(b.outcome === 'timeout') - Number(a.outcome === 'timeout') || b.ms - a.ms

export function noteRun(book: HookBook, run: HookRun): HookBook {
  const was = book.events[run.event]
  const events: Record<string, EventStats> = {
    ...book.events,
    [run.event]: {
      runs: (was?.runs ?? 0) + 1,
      slowestMs: Math.max(was?.slowestMs ?? 0, run.ms),
      totalMs: (was?.totalMs ?? 0) + run.ms,
      timeouts: (was?.timeouts ?? 0) + (run.outcome === 'timeout' ? 1 : 0),
      lastMs: run.ms,
      lastAt: run.at,
      lastLimitMs: run.limitMs,
      lastOutcome: run.outcome,
    },
  }

  return { events, worst: [...book.worst, run].sort(worse).slice(0, WORST_ROWS) }
}

export const worstRows = (book: HookBook): HookRun[] => book.worst

export type EventRow = {
  event: string
  runs: number
  slowestMs: number
  averageMs: number
  timeouts: number
}

// One row per event, the one with the slowest run first.
export const eventRows = (book: HookBook): EventRow[] =>
  Object.entries(book.events)
    .map(([event, stats]) => ({
      event,
      runs: stats.runs,
      slowestMs: stats.slowestMs,
      averageMs: stats.totalMs / stats.runs,
      timeouts: stats.timeouts,
    }))
    .sort((a, b) => b.slowestMs - a.slowestMs)

const span = (ms: number): string => (ms < 1_000 ? `${Math.round(ms)} ms` : `${Number((ms / 1_000).toFixed(1))} s`)

// The hover of an event's Node.
export function hoverFor(event: string, book: HookBook, limits: Limits): string {
  const stats = book.events[event]
  const limit = limits[event]
  const ran =
    stats === undefined
      ? 'not run yet'
      : [
          `${stats.runs} ${stats.runs === 1 ? 'run' : 'runs'}`,
          `slowest ${span(stats.slowestMs)}`,
          `last ${span(stats.lastMs)}`,
          ...(stats.timeouts > 0 ? [`${stats.timeouts} timed out`] : []),
        ].join(', ')
  const limited =
    limit === undefined
      ? 'no settings hook is configured for it'
      : `${limit.limitMs === null ? 'no limit' : `limit ${span(limit.limitMs)}`}; configured: ${limit.hooks.join(', ')}`

  return `${event}: ${ran}; ${limited}`
}

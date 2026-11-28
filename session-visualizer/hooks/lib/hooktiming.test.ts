import { expect, test } from 'claude-code/testing'

import {
  DEFAULT_TIMEOUT_MS,
  WORST_ROWS,
  createBook,
  eventRows,
  forWhat,
  heatOf,
  hoverFor,
  limitsFrom,
  noteRun,
  outcomeOf,
  worstRows,
} from './hooktiming'
import type { HookRun } from './hooktiming'

const run = (over: Partial<HookRun> & { id: string }): HookRun => ({
  at: 0,
  event: 'PreToolUse',
  forWhat: 'Bash',
  ms: 100,
  limitMs: 10_000,
  outcome: 'ok',
  ...over,
})

test("limitsFrom: reads each hook's timeout in seconds and keeps the shortest per event", () => {
  const limits = limitsFrom({
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'a.sh', timeout: 5 }] },
      { hooks: [{ type: 'command', command: 'b.sh', timeout: 20 }] },
    ],
  })
  expect(limits.PreToolUse?.limitMs).toBe(5_000)
  expect(limits.PreToolUse?.hooks).toEqual(['a.sh', 'b.sh'])
})

test('limitsFrom: a hook with no timeout is taken as the default', () => {
  const limits = limitsFrom({ Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] })
  expect(limits.Stop?.limitMs).toBe(DEFAULT_TIMEOUT_MS)
})

test('limitsFrom: anything that is not the settings shape yields no limits, and never throws', () => {
  for (const bad of [undefined, null, 5, 'x', [], { PreToolUse: 'no' }, { Stop: [null, { hooks: 3 }] }]) {
    expect(() => limitsFrom(bad)).not.toThrow()
  }
  expect(limitsFrom(undefined)).toEqual({})
  expect(limitsFrom({ Stop: [null, { hooks: 3 }] }).Stop).toBeUndefined()
})

test('limitsFrom: a hook that is not a command is named by its type', () => {
  const limits = limitsFrom({ Stop: [{ hooks: [{ type: 'prompt', prompt: 'p', timeout: 3 }] }] })
  expect(limits.Stop?.hooks).toEqual(['prompt'])
})

test('outcomeOf: a run that reached the limit timed out, whatever it returned', () => {
  expect(outcomeOf({}, 5_000, 5_000)).toBe('timeout')
  expect(outcomeOf({ block: 'no' }, 9_000, 5_000)).toBe('timeout')
})
test('outcomeOf: a block or deny is blocked', () => {
  expect(outcomeOf({ block: 'no' }, 10, 5_000)).toBe('blocked')
  expect(outcomeOf({ deny: 'no' }, 10, 5_000)).toBe('blocked')
  expect(outcomeOf({ preventContinuation: true }, 10, null)).toBe('blocked')
})
test('outcomeOf: otherwise ok; with no limit nothing times out', () => {
  expect(outcomeOf({}, 10, 5_000)).toBe('ok')
  expect(outcomeOf({}, 999_999, null)).toBe('ok')
  expect(outcomeOf(undefined, 10, null)).toBe('ok')
})

test('heatOf: is the share of the limit used, held to 0..1; null with no limit', () => {
  expect(heatOf(2_500, 5_000)).toBe(0.5)
  expect(heatOf(9_000, 5_000)).toBe(1)
  expect(heatOf(0, 5_000)).toBe(0)
  expect(heatOf(100, null)).toBeNull()
})

test('forWhat: names the tool for a tool event, else "turn"', () => {
  expect(forWhat({ tool_name: 'Bash' })).toBe('Bash')
  expect(forWhat({ tool: 'Read' })).toBe('Read')
  expect(forWhat({})).toBe('turn')
  expect(forWhat({ tool_name: 5 })).toBe('turn')
})

test('the book: counts runs per event with slowest, average and timeouts', () => {
  let book = createBook()
  book = noteRun(book, run({ id: 'a', ms: 100 }))
  book = noteRun(book, run({ id: 'b', ms: 300 }))
  book = noteRun(book, run({ id: 'c', ms: 12_000, outcome: 'timeout' }))
  const [row] = eventRows(book)
  expect(row).toMatchObject({ event: 'PreToolUse', runs: 3, slowestMs: 12_000, timeouts: 1 })
  expect(Math.round(row!.averageMs)).toBe(4_133)
})

test('the book: event rows are slowest first', () => {
  let book = createBook()
  book = noteRun(book, run({ id: 'a', event: 'Stop', ms: 50 }))
  book = noteRun(book, run({ id: 'b', event: 'PreToolUse', ms: 500 }))
  expect(eventRows(book).map(row => row.event)).toEqual(['PreToolUse', 'Stop'])
})

test('the book: the worst list holds five, timed-out runs first, then slowest', () => {
  let book = createBook()
  for (let i = 0; i < 10; i++) book = noteRun(book, run({ id: `r${i}`, ms: 100 * (i + 1) }))
  book = noteRun(book, run({ id: 't', ms: 20, outcome: 'timeout' }))
  const rows = worstRows(book)
  expect(rows).toHaveLength(WORST_ROWS)
  expect(rows[0]!.id).toBe('t')
  expect(rows.slice(1).map(r => r.ms)).toEqual([1_000, 900, 800, 700])
})

test('the book: noteRun does not change the book it was given', () => {
  const book = createBook()
  noteRun(book, run({ id: 'a' }))
  expect(eventRows(book)).toEqual([])
})

test('hoverFor: tells runs, slowest, last, limit and the configured hooks', () => {
  let book = createBook()
  book = noteRun(book, run({ id: 'a', ms: 100 }))
  book = noteRun(book, run({ id: 'b', ms: 400 }))
  const text = hoverFor('PreToolUse', book, { PreToolUse: { limitMs: 5_000, hooks: ['a.sh'] } })
  expect(text).toContain('2 runs')
  expect(text).toContain('slowest 400 ms')
  expect(text).toContain('last 400 ms')
  expect(text).toContain('limit 5 s')
  expect(text).toContain('a.sh')
})
test('hoverFor: says so when no hook is configured for the event', () => {
  const book = noteRun(createBook(), run({ id: 'a', event: 'Stop' }))
  expect(hoverFor('Stop', book, {})).toContain('no settings hook')
})

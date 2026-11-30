import { expect, test } from 'claude-code/testing'

import {
  AGENT_MAX,
  AGENT_MIN,
  CALL_COLUMNS,
  CALL_FLOOR,
  CALL_MIN,
  ERROR_COLOR,
  EVENT_COLUMNS,
  EVENT_FLOOR,
  EVENT_MIN,
  FOR_MAX,
  FOR_MIN,
  HOOK_COLUMNS,
  OK_COLOR,
  RUN_FLOOR,
  TOOK_SCALE,
  callLayout,
  eventNameWidth,
  heatColor,
  runLayout,
  tokenText,
  tookColor,
} from './table'

test('tokenText: short counts as they are, thousands as k, millions as M', () => {
  expect(tokenText(0)).toBe('0')
  expect(tokenText(999)).toBe('999')
  expect(tokenText(1_200)).toBe('1.2k')
  expect(tokenText(12_345)).toBe('12k')
  expect(tokenText(1_200_000)).toBe('1.2M')
  expect(tokenText(84_000)).toBe('84k')
})

test('tokenText: a count that rounds up to the next unit moves to it', () => {
  expect(tokenText(999_999)).toBe('1M')
  expect(tokenText(9_999)).toBe('10k')
})

test('tokenText: no count shows a dash, never NaN or a negative', () => {
  expect(tokenText(null)).toBe('–')
  expect(tokenText(undefined)).toBe('–')
  expect(tokenText(Number.NaN)).toBe('–')
  expect(tokenText(-3)).toBe('–')
})

const step = (ms: number): number => (TOOK_SCALE as readonly string[]).indexOf(tookColor(ms))

test('a call up to 500 ms is green, the same green as ok', () => {
  expect(tookColor(0)).toBe(OK_COLOR)
  expect(tookColor(120)).toBe(OK_COLOR)
  expect(tookColor(500)).toBe(OK_COLOR)
})

test('past 500 ms a call reddens step by step, and is red from 5 s', () => {
  const steps = [600, 1_000, 1_600, 2_500, 4_000, 5_000].map(step)
  expect(steps).toEqual([...steps].sort((a, b) => a - b))
  expect(step(1_000) > 0).toBe(true)
  expect(step(1_600)).toBe(3)
  expect(tookColor(5_000)).toBe(ERROR_COLOR)
  expect(tookColor(60_000)).toBe(ERROR_COLOR)
})

test('a time that is not a number stays green instead of throwing', () => {
  expect(tookColor(Number.NaN)).toBe(OK_COLOR)
  expect(tookColor(-5)).toBe(OK_COLOR)
})

test('heatColor runs the same scale over a share of a limit, held to 0..1', () => {
  expect(heatColor(0)).toBe(OK_COLOR)
  expect(heatColor(1)).toBe(ERROR_COLOR)
  expect(heatColor(7)).toBe(ERROR_COLOR)
  expect(heatColor(-1)).toBe(OK_COLOR)
})

// ---- The three tables' columns ---------------------------------------------------

// The cells one row of each table lays out in a pane `columns` wide.
const callCells = (columns: number): number => {
  const { call, agent } = callLayout(columns)

  return total(CALL_COLUMNS) + CALL_COLUMNS.tokens + call + agent
}
const runCells = (columns: number): number => {
  const { event, forWhat } = runLayout(columns)

  return total(HOOK_COLUMNS) + event + forWhat
}
const eventCells = (columns: number): number => total(EVENT_COLUMNS) + eventNameWidth(columns)
const total = (columns: Record<string, number>): number => Object.values(columns).reduce((sum, one) => sum + one, 0)

test('at or above its floor each table fills the pane exactly, leaving one cell of slack', () => {
  for (let columns = CALL_FLOOR; columns <= 200; columns += 1) expect(callCells(columns)).toBe(columns - 1)
  for (let columns = RUN_FLOOR; columns <= 200; columns += 1) expect(runCells(columns)).toBe(columns - 1)
  for (let columns = EVENT_FLOOR; columns <= 200; columns += 1) expect(eventCells(columns)).toBe(columns - 1)
})

test('below its floor a table keeps its floor layout, wider than the pane, so it scrolls', () => {
  for (const columns of [0, 20, 40, CALL_FLOOR - 1]) {
    expect(callLayout(columns)).toEqual(callLayout(CALL_FLOOR))
    expect(callCells(columns)).toBe(CALL_FLOOR - 1)
  }
  expect(runLayout(RUN_FLOOR - 1)).toEqual(runLayout(RUN_FLOOR))
  expect(eventNameWidth(EVENT_FLOOR - 1)).toBe(eventNameWidth(EVENT_FLOOR))
  expect(callCells(40)).toBeGreaterThan(40)
})

test('at the floor every flexible column is at its minimum, and above it Agent and For grow first', () => {
  expect(callLayout(CALL_FLOOR)).toEqual({ call: CALL_MIN, agent: AGENT_MIN })
  expect(runLayout(RUN_FLOOR)).toEqual({ event: EVENT_MIN, forWhat: FOR_MIN })
  expect(eventNameWidth(EVENT_FLOOR)).toBe(EVENT_MIN)
  // Agent reaches its maximum before Call takes any more.
  expect(callLayout(CALL_FLOOR + AGENT_MAX - AGENT_MIN)).toEqual({ call: CALL_MIN, agent: AGENT_MAX })
  expect(callLayout(CALL_FLOOR + AGENT_MAX - AGENT_MIN + 5)).toEqual({ call: CALL_MIN + 5, agent: AGENT_MAX })
  expect(runLayout(RUN_FLOOR + FOR_MAX - FOR_MIN)).toEqual({ event: EVENT_MIN, forWhat: FOR_MAX })
  expect(runLayout(RUN_FLOOR + FOR_MAX - FOR_MIN + 5)).toEqual({ event: EVENT_MIN + 5, forWhat: FOR_MAX })
})

test('no column shrinks as the pane widens, and none is ever zero', () => {
  let was = { call: 0, agent: 0, event: 0, forWhat: 0, name: 0 }
  for (let columns = 0; columns <= 200; columns += 1) {
    const now = {
      ...callLayout(columns),
      event: runLayout(columns).event,
      forWhat: runLayout(columns).forWhat,
      name: eventNameWidth(columns),
    }
    for (const key of Object.keys(now) as (keyof typeof now)[]) {
      expect(now[key]).toBeGreaterThanOrEqual(was[key])
      expect(now[key]).toBeGreaterThan(0)
    }
    was = now
  }
})

test('the floors sit at about the width people run the pane: every column shows at 65 columns without scrolling', () => {
  expect(CALL_FLOOR).toBeLessThanOrEqual(65)
  expect(RUN_FLOOR).toBeLessThanOrEqual(65)
  expect(EVENT_FLOOR).toBeLessThanOrEqual(65)
})

test('a fixed column is wide enough for the longest thing it shows', () => {
  expect('23:17:46'.length).toBeLessThan(CALL_COLUMNS.time)
  expect('Permissions'.length).toBeLessThan(CALL_COLUMNS.lane)
  // The longest counts are four characters: 999k and 1.2M.
  expect(tokenText(999_000).length).toBeLessThan(CALL_COLUMNS.tokens)
  expect(tokenText(1_200_000).length).toBeLessThan(CALL_COLUMNS.tokens)
  // A hook limit of 100 s or more is seven characters, as is a Took of 100 s or more.
  expect('120.0 s'.length).toBeLessThan(HOOK_COLUMNS.limit)
  expect('120.0 s'.length).toBeLessThan(HOOK_COLUMNS.took)
  // Headers are not cut, so each must fit its column at the floor.
  expect('Agent'.length).toBeLessThan(AGENT_MIN)
  expect('Limit'.length).toBeLessThan(HOOK_COLUMNS.limit)
  expect('123.4 s'.length).toBeLessThan(CALL_COLUMNS.took)
  expect('running'.length).toBeLessThan(CALL_COLUMNS.result)
  expect('timed out'.length).toBeLessThan(HOOK_COLUMNS.result)
  expect('PostToolUseFailure'.length).toBeLessThan(EVENT_MIN)
  expect('Timeouts'.length).toBeLessThan(EVENT_COLUMNS.timeouts)
})

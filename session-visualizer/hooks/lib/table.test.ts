import { expect, test } from 'claude-code/testing'

import {
  CALL_COLUMNS,
  CALL_MIN,
  ERROR_COLOR,
  EVENT_COLUMNS,
  EVENT_MIN,
  HOOK_COLUMNS,
  OK_COLOR,
  TOOK_SCALE,
  callWidth,
  eventNameWidth,
  heatColor,
  runEventWidth,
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
const callCells = (columns: number): number =>
  CALL_COLUMNS.time + CALL_COLUMNS.lane + callWidth(columns) + CALL_COLUMNS.agent + 2 * CALL_COLUMNS.tokens + CALL_COLUMNS.took + CALL_COLUMNS.result
const runCells = (columns: number): number =>
  HOOK_COLUMNS.time + runEventWidth(columns) + HOOK_COLUMNS.forWhat + HOOK_COLUMNS.took + HOOK_COLUMNS.limit + HOOK_COLUMNS.result
const eventCells = (columns: number): number =>
  eventNameWidth(columns) + EVENT_COLUMNS.runs + EVENT_COLUMNS.slowest + EVENT_COLUMNS.average + EVENT_COLUMNS.timeouts

test('in a pane wide enough, each table fills it exactly: the name column takes what the others leave', () => {
  for (const columns of [100, 120, 160, 200]) {
    expect(callCells(columns)).toBe(columns - 1)
    expect(runCells(columns)).toBe(columns - 1)
    expect(eventCells(columns)).toBe(columns - 1)
  }
})

test('in a pane too narrow, the name column stops at its minimum and the table is wider than the pane (it scrolls)', () => {
  for (const columns of [0, 20, 32, 45, 55]) {
    expect(callWidth(columns)).toBe(CALL_MIN)
    expect(runEventWidth(columns)).toBe(EVENT_MIN)
    expect(eventNameWidth(columns)).toBe(EVENT_MIN)
  }
  expect(callCells(32)).toBeGreaterThan(32)
  expect(runCells(32)).toBeGreaterThan(32)
  expect(eventCells(32)).toBeGreaterThan(32)
})

test('the name column never shrinks as the pane widens, and no column ever goes to zero', () => {
  let call = 0
  let run = 0
  let event = 0
  for (let columns = 0; columns <= 200; columns += 1) {
    expect(callWidth(columns)).toBeGreaterThanOrEqual(call)
    expect(runEventWidth(columns)).toBeGreaterThanOrEqual(run)
    expect(eventNameWidth(columns)).toBeGreaterThanOrEqual(event)
    call = callWidth(columns)
    run = runEventWidth(columns)
    event = eventNameWidth(columns)
  }
  for (const width of [...Object.values(CALL_COLUMNS), ...Object.values(HOOK_COLUMNS), ...Object.values(EVENT_COLUMNS)]) {
    expect(width).toBeGreaterThan(0)
  }
})

test('the minimum Event width holds the longest event name, so no event is cut at any pane width', () => {
  // The engine's longest hook event name.
  expect('PermissionRequest'.length).toBeLessThan(EVENT_MIN)
})

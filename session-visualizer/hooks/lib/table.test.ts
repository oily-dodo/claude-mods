import { expect, test } from 'claude-code/testing'

import {
  ERROR_COLOR,
  EVENT_COLUMNS,
  EVENT_MIN,
  FOR_MIN,
  HOOK_COLUMNS,
  OK_COLOR,
  TOOK_SCALE,
  eventColumns,
  heatColor,
  runColumns,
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

// ---- The two Hooks lists' columns ------------------------------------------------

// The cells the "Slowest hook runs" list lays out in a pane `columns` wide.
const runCells = (columns: number): number => {
  const c = runColumns(columns)

  return (
    (c.time ? HOOK_COLUMNS.time : 0) +
    c.event +
    c.forWhat +
    HOOK_COLUMNS.took +
    (c.limit ? HOOK_COLUMNS.limit : 0) +
    HOOK_COLUMNS.result
  )
}

const eventCells = (columns: number): number => {
  const c = eventColumns(columns)

  return (
    c.event +
    EVENT_COLUMNS.runs +
    (c.slowest ? EVENT_COLUMNS.slowest : 0) +
    (c.average ? EVENT_COLUMNS.average : 0) +
    EVENT_COLUMNS.timeouts
  )
}

test('the Hooks lists use exactly the room they have, so no row can push its neighbours out of line', () => {
  // From a wide pane down to one so narrow that only the always-kept columns fit.
  for (let columns = 60; columns <= 200; columns += 1) {
    expect(runCells(columns)).toBe(columns - 1)
    expect(eventCells(columns)).toBe(columns - 1)
  }
})

test('the runs list shrinks Event first, then For, then drops For, Time and Limit in that order', () => {
  const wide = runColumns(160)
  expect(wide).toEqual({ limit: true, time: true, forWhat: HOOK_COLUMNS.forWhat, event: 160 - 1 - 48 })

  // Event stops at its minimum before For starts to shrink.
  const fits = HOOK_COLUMNS.took + HOOK_COLUMNS.result + HOOK_COLUMNS.limit + HOOK_COLUMNS.time + 1
  expect(runColumns(fits + EVENT_MIN + HOOK_COLUMNS.forWhat)).toMatchObject({ forWhat: HOOK_COLUMNS.forWhat, event: EVENT_MIN })
  const shrunk = runColumns(fits + EVENT_MIN + FOR_MIN + 2)
  expect(shrunk).toMatchObject({ time: true, limit: true, forWhat: FOR_MIN + 2, event: EVENT_MIN })

  // Then For goes, then Time, then Limit.
  const noFor = runColumns(fits + EVENT_MIN + FOR_MIN - 1)
  expect(noFor).toMatchObject({ forWhat: 0, time: true, limit: true })
  const noTime = runColumns(fits + EVENT_MIN - 1)
  expect(noTime).toMatchObject({ forWhat: 0, time: false, limit: true })
  const noLimit = runColumns(fits - HOOK_COLUMNS.time + EVENT_MIN - 1)
  expect(noLimit).toMatchObject({ forWhat: 0, time: false, limit: false })
})

test('narrowing the pane only ever takes columns away: none comes back at a smaller width', () => {
  let was = runColumns(200)
  let wasEvents = eventColumns(200)
  for (let columns = 199; columns >= 20; columns -= 1) {
    const now = runColumns(columns)
    expect(now.limit && !was.limit).toBe(false)
    expect(now.time && !was.time).toBe(false)
    expect(now.forWhat > 0 && was.forWhat === 0).toBe(false)
    const nowEvents = eventColumns(columns)
    expect(nowEvents.slowest && !wasEvents.slowest).toBe(false)
    expect(nowEvents.average && !wasEvents.average).toBe(false)
    was = now
    wasEvents = nowEvents
  }
})

test('the events list drops Average, then Slowest, and keeps Runs and Timeouts', () => {
  expect(eventColumns(160)).toEqual({ slowest: true, average: true, event: 160 - 1 - 37 })
  const fixed = EVENT_COLUMNS.runs + EVENT_COLUMNS.timeouts + 1
  expect(eventColumns(fixed + EVENT_COLUMNS.slowest + EVENT_COLUMNS.average + EVENT_MIN)).toMatchObject({
    slowest: true,
    average: true,
    event: EVENT_MIN,
  })
  expect(eventColumns(fixed + EVENT_COLUMNS.slowest + EVENT_COLUMNS.average + EVENT_MIN - 1)).toMatchObject({
    slowest: true,
    average: false,
  })
  expect(eventColumns(fixed + EVENT_COLUMNS.slowest + EVENT_MIN - 1)).toMatchObject({ slowest: false, average: false })
})

test('in a pane too narrow for any list the Event column keeps a floor instead of going to zero or below', () => {
  for (const columns of [0, 10, 25, 30]) {
    expect(runColumns(columns).event).toBeGreaterThanOrEqual(6)
    expect(eventColumns(columns).event).toBeGreaterThanOrEqual(6)
  }
})

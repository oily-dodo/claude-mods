import { expect, test } from 'claude-code/testing'

import { ERROR_COLOR, OK_COLOR, TOOK_SCALE, heatColor, tookColor } from './table'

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

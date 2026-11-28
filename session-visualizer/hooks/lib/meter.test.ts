import { expect, test } from 'claude-code/testing'

import {
  METER,
  createMeter,
  noteEvent,
  noteHandler,
  noteRedraw,
  p95,
  perSecond,
} from './meter'

test('p95 is the 95th of 100 handler times, and null before any', () => {
  const meter = createMeter(0)
  expect(p95(meter)).toBe(null)

  for (let ms = 100; ms >= 1; ms--) noteHandler(meter, ms)

  expect(p95(meter)).toBe(95)
})

test('only the latest samples are kept, so an old slow spell stops counting', () => {
  const meter = createMeter(0)
  for (let i = 0; i < METER.samples; i++) noteHandler(meter, 50)
  for (let i = 0; i < METER.samples; i++) noteHandler(meter, 1)

  expect(meter.handlerMs).toHaveLength(METER.samples)
  expect(p95(meter)).toBe(1)
})

test('the peak counts the most redraws inside any one second', () => {
  const meter = createMeter(0)
  // Ten in the first second, then three spread over the next.
  for (let i = 0; i < 10; i++) noteRedraw(meter, i * 100)
  for (const at of [1_500, 2_000, 2_500]) noteRedraw(meter, at)

  expect(meter.peakRedrawsPerSecond).toBe(10)
  expect(meter.totalRedraws).toBe(13)
})

test('the rate is averaged over the window, or over the time since a reset', () => {
  const meter = createMeter(0)
  for (let i = 1; i <= 20; i++) noteEvent(meter, i * 50)

  // One second in: 20 events over 1 s, not over the 5 s window.
  expect(perSecond(meter.events, 1_000, meter.startedAt)).toBe(20)
  // Long after, the window has emptied.
  expect(perSecond(meter.events, 60_000, meter.startedAt)).toBe(0)
})

test('timestamps older than the window are dropped as new ones come', () => {
  const meter = createMeter(0)
  noteEvent(meter, 0)
  noteEvent(meter, METER.windowMs + 1)

  expect(meter.events).toEqual([METER.windowMs + 1])
})

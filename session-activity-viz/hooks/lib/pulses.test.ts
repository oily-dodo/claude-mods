import { expect, test } from 'claude-code/testing'

import { PULSE, createPulses, play, request } from './pulses'
import type { PulseRequest } from './pulses'

const out = (id: string, extra: Partial<PulseRequest> = {}): PulseRequest => ({
  id,
  hub: 'main',
  lane: 'Files',
  key: '/p/a.ts',
  direction: 'out',
  failed: false,
  ...extra,
})

test('a requested Pulse starts at the Hub on its first draw, however late that draw is', () => {
  const asked = request(createPulses(), out('t1'))

  const { frame } = play(asked, 9_999)

  expect(frame).toEqual([{ ...out('t1'), begin: 0, dur: PULSE.travelMs }])
})

test('a redraw mid-flight continues the Pulse with a negative begin; once it has landed it is gone', () => {
  const first = play(request(createPulses(), out('t1')), 1_000)

  const midway = play(first.state, 1_200)
  expect(midway.frame).toEqual([{ ...out('t1'), begin: -200, dur: PULSE.travelMs }])

  const nearlyThere = play(midway.state, 1_499)
  expect(nearlyThere.frame.map(pulse => pulse.begin)).toEqual([-499])

  const landed = play(nearlyThere.state, 1_500)
  expect(landed.frame).toEqual([])
  expect(play(landed.state, 9_000).frame).toEqual([])
})

test('an inbound Pulse waits for its outbound to land, keeps its failure, and carries on across redraws', () => {
  const sent = play(request(createPulses(), out('t1')), 1_000)
  const failedBack = request(sent.state, out('t1', { direction: 'in', failed: true }))

  // The Activity finished 100 ms in: the way back opens only at 1500.
  const early = play(failedBack, 1_100)
  expect(early.frame.map(p => [p.direction, p.begin, p.failed])).toEqual([
    ['out', -100, false],
    ['in', 400, true],
  ])

  const landing = play(early.state, 1_500)
  expect(landing.frame.map(p => [p.direction, p.begin])).toEqual([['in', 0]])

  const back = play(landing.state, 1_700)
  expect(back.frame.map(p => [p.direction, p.begin])).toEqual([['in', -200]])
  expect(play(back.state, 2_000).frame).toEqual([])
})

test('an inbound Pulse whose outbound is not known (or has already landed) starts at once', () => {
  const alone = play(request(createPulses(), out('t9', { direction: 'in' })), 5_000)
  expect(alone.frame.map(p => p.begin)).toEqual([0])

  const sent = play(request(createPulses(), out('t1')), 1_000)
  const late = play(request(sent.state, out('t1', { direction: 'in' })), 3_000)
  expect(late.frame.map(p => [p.direction, p.begin])).toEqual([['in', 0]])
})

test('a burst is capped at the most Pulses that play at once; the excess is dropped and counted', () => {
  let state = createPulses()
  for (let n = 0; n < 500; n++) state = request(state, out(`t${n}`))

  const burst = play(state, 1_000)
  expect(burst.frame).toHaveLength(PULSE.maxPlaying)
  // The first ones asked for are the ones drawn.
  expect(burst.frame[0]?.id).toBe('t0')
  expect(burst.state.dropped).toBe(500 - PULSE.maxPlaying)

  // Once they have landed there is room again, and the count keeps its total.
  const later = play(request(burst.state, out('after')), 2_000)
  expect(later.frame.map(p => p.id)).toEqual(['after'])
  expect(later.state.dropped).toBe(500 - PULSE.maxPlaying)
})

test('the Pulse state survives a round trip through JSON, so it can live in $.state', () => {
  const sent = play(request(createPulses(), out('t1')), 1_000)
  const state = request(sent.state, out('t1', { direction: 'in', failed: true }))

  const copy = JSON.parse(JSON.stringify(state))
  expect(copy).toEqual(state)
  expect(play(copy, 1_200)).toEqual(play(state, 1_200))
})

import { expect, test } from 'claude-code/testing'

import { LANES } from './model'
import { lengthOf, script } from './demo'
import type { Step } from './demo'

const starts = (steps: Step[]) =>
  steps.flatMap(step => (step.kind === 'start' ? [step] : []))
const ends = (steps: Step[]) => steps.flatMap(step => (step.kind === 'end' ? [step] : []))

test('the burst touches every Lane, with a failure, a hook timeout and a nested subagent', () => {
  const steps = script('burst', 'r1')

  const lanes = new Set(starts(steps).map(step => step.activity.lane))
  expect([...lanes].sort()).toEqual([...LANES].sort())

  const failed = ends(steps).filter(step => step.result === 'error')
  // A failed npm test and a denied permission check.
  expect(failed.length).toBe(3)

  // A tool the mode allows, one asked about and one denied; and three models.
  const verdicts = steps.flatMap(step => (step.kind === 'verdict' ? [step.decision] : []))
  expect(verdicts.sort()).toEqual(['allow', 'ask', 'deny'])
  const models = new Set(starts(steps).filter(step => step.activity.lane === 'Model').map(step => step.activity.key))
  expect(models.size).toBe(3)

  const hook = starts(steps).find(step => step.activity.key === 'PreToolUse')!
  const hookEnd = ends(steps).find(step => step.id === hook.activity.id)!
  expect(hookEnd.result).toBe('error')
  expect(hookEnd.at - hook.at >= 5_000).toBe(true)

  const spawns = steps.flatMap(step => (step.kind === 'spawn' ? [step] : []))
  expect(spawns.map(({ hub, parent }) => ({ hub, parent }))).toEqual([
    { hub: 'r1-a1', parent: 'main' },
    { hub: 'r1-a2', parent: 'r1-a1' },
  ])
  const ended = steps.flatMap(step => (step.kind === 'endHub' ? [step.hub] : []))
  expect(ended.sort()).toEqual(['r1-a1', 'r1-a2'])
})

test('every Activity ends once, after it starts, and the steps are in time order', () => {
  for (const scenario of ['burst', 'rate', 'flood', 'nodes'] as const) {
    const steps = script(scenario, 'r1')
    for (const start of starts(steps)) {
      const matching = ends(steps).filter(step => step.id === start.activity.id)
      expect(matching).toHaveLength(1)
      expect(matching[0]!.at > start.at).toBe(true)
    }
    const times = steps.map(step => step.at)
    expect(times).toEqual([...times].sort((a, b) => a - b))
  }
})

test('two runs never share an Activity or a Hub', () => {
  const ids = (run: string) => starts(script('burst', run)).map(step => step.activity.id)

  expect(ids('r1').some(id => ids('r2').includes(id))).toBe(false)
  expect(starts(script('burst', 'r2')).some(step => step.activity.agentId === 'r2-a1')).toBe(true)
})

test('the stress scripts have the counts and spans the plan names', () => {
  const rate = starts(script('rate', 'r'))
  expect(rate).toHaveLength(600)
  expect(rate[rate.length - 1]!.at < 30_000).toBe(true)

  const flood = starts(script('flood', 'r'))
  expect(flood).toHaveLength(500)
  expect(flood[flood.length - 1]!.at < 2_000).toBe(true)

  const nodes = starts(script('nodes', 'r'))
  expect(new Set(nodes.map(step => step.activity.key)).size).toBe(200)
  expect(lengthOf(script('nodes', 'r')) < 4_200).toBe(true)
})

test('demo labels go through the same sanitizer as real Activities', () => {
  const web = starts(script('burst', 'r')).find(step => step.activity.lane === 'Web')!

  expect(web.activity.label).toBe('docs.example.com')
  expect(web.activity.hover.includes('?')).toBe(false)
})

test('the burst plays timed hook runs for the lists, one of them timed out', () => {
  const runs = script('burst', 'r').flatMap(step => (step.kind === 'hook' ? [step.run] : []))
  expect(runs.length >= 5).toBe(true)
  expect(runs.some(run => run.outcome === 'timeout' && run.ms >= (run.limitMs ?? Infinity))).toBe(true)
})

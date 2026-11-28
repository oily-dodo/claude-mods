import { expect, test } from 'claude-code/testing'

import { cacheShare, createModelBook, hoverForModel, hoverForTotals, noteStep, usageFrom } from './modeluse'
import type { Step } from './modeluse'

const usage = (over: Record<string, unknown> = {}) => ({
  input_tokens: 100,
  output_tokens: 50,
  cache_read_input_tokens: 900,
  cache_creation_input_tokens: 0,
  model: 'claude-opus-5-5',
  ...over,
})

const step = (over: Partial<Step> = {}): Step => ({
  at: 1_000,
  requested: 'claude-opus-5-5',
  ms: 800,
  effort: 'high',
  usage: usageFrom(usage()),
  ...over,
})

test('usageFrom: reads the API usage and refuses anything that is not usage', () => {
  expect(usageFrom(usage())).toEqual({
    input: 100,
    output: 50,
    cacheRead: 900,
    cacheWrite: 0,
    model: 'claude-opus-5-5',
  })
  expect(usageFrom(null)).toBeNull()
  expect(usageFrom(undefined)).toBeNull()
  expect(usageFrom('text')).toBeNull()
  expect(usageFrom({})).toBeNull()
})

test('usageFrom: a missing or bad number counts as 0, never NaN', () => {
  const read = usageFrom(usage({ input_tokens: 'x', cache_read_input_tokens: undefined, output_tokens: -4 }))
  expect(read?.input).toBe(0)
  expect(read?.cacheRead).toBe(0)
  expect(read?.output).toBe(0)
})

test('noteStep: one record per model, summing requests and tokens', () => {
  let book = createModelBook()
  book = noteStep(book, step())
  book = noteStep(book, step({ at: 2_000, ms: 1_200, usage: usageFrom(usage({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 90 })) }))
  const opus = book.models['claude-opus-5-5']
  expect(opus?.requests).toBe(2)
  expect(opus?.input).toBe(110)
  expect(opus?.output).toBe(55)
  expect(opus?.cacheRead).toBe(990)
  expect(opus?.slowestMs).toBe(1_200)
  expect(opus?.lastMs).toBe(1_200)
  expect(opus?.lastAt).toBe(2_000)
  expect(Object.keys(book.models)).toEqual(['claude-opus-5-5'])
})

test('noteStep: a step answered by another model is counted under the model that answered', () => {
  const book = noteStep(createModelBook(), step({ requested: 'opus', usage: usageFrom(usage({ model: 'claude-haiku-5-5' })) }))
  expect(Object.keys(book.models)).toEqual(['claude-haiku-5-5'])
})

test('noteStep: a step with no response counts as a request under the requested model, with no tokens', () => {
  const book = noteStep(createModelBook(), step({ usage: null }))
  const opus = book.models['claude-opus-5-5']
  expect(opus?.requests).toBe(1)
  expect(opus?.input).toBe(0)
  expect(book.totals).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
})

test('totals always equal the sum of the models', () => {
  let book = createModelBook()
  book = noteStep(book, step())
  book = noteStep(book, step({ requested: 'haiku', usage: usageFrom(usage({ model: 'claude-haiku-5-5', input_tokens: 7, output_tokens: 3 })) }))
  const models = Object.values(book.models)
  expect(book.totals.input).toBe(models.reduce((n, m) => n + m.input, 0))
  expect(book.totals.output).toBe(models.reduce((n, m) => n + m.output, 0))
  expect(book.totals.cacheRead).toBe(models.reduce((n, m) => n + m.cacheRead, 0))
})

test('noteStep never changes the book it was given', () => {
  const book = createModelBook()
  const before = JSON.stringify(book)
  noteStep(book, step())
  expect(JSON.stringify(book)).toBe(before)
})

test('cacheShare: the part of the input the cache served, null with no input', () => {
  expect(Math.round((cacheShare({ input: 100, output: 0, cacheRead: 900, cacheWrite: 0 }) ?? 0) * 100)).toBe(90)
  expect(cacheShare({ input: 0, output: 5, cacheRead: 0, cacheWrite: 0 })).toBeNull()
})

test('hoverForModel: requests, tokens, cache share, effort and timing', () => {
  const book = noteStep(createModelBook(), step())
  const text = hoverForModel('claude-opus-5-5', book)
  expect(text).toContain('claude-opus-5-5')
  expect(text).toContain('1 request')
  expect(text).toContain('in 100')
  expect(text).toContain('out 50')
  expect(text).toContain('cache 90%')
  expect(text).toContain('effort high')
  expect(text).toContain('slowest 800 ms')
})

test('hoverForModel: a model not seen yet says so instead of throwing', () => {
  expect(hoverForModel('nothing', createModelBook())).toContain('no requests yet')
})

test('hoverForTotals: the session total with exact figures', () => {
  const book = noteStep(createModelBook(), step())
  const text = hoverForTotals(book)
  expect(text).toContain('in 100')
  expect(text).toContain('out 50')
  expect(text).toContain('cache read 900')
})

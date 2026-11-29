// Which models the session used, and the tokens they spent, for the Model
// Lane and the token total in the drawing. Pure: the wiring times
// `await next(e)` on a `turn.step` and hands the response's `usage` here.
// Nothing in this file touches the engine.

import { tokenText } from './table'

export type Usage = {
  // Uncached input tokens.
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  // The model that answered, as the API reports it.
  model: string
}

export type Totals = { input: number; output: number; cacheRead: number; cacheWrite: number }

// One model request, as the wiring saw it.
export type Step = {
  at: number
  // The model the request named; used when no response says another answered.
  requested: string
  ms: number
  effort?: string | number
  usage: Usage | null
}

export type ModelStats = {
  requests: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalMs: number
  slowestMs: number
  lastMs: number
  lastAt: number
  lastEffort: string | null
}

// The whole record: plain data, kept in `$.state`.
export type ModelBook = {
  models: Record<string, ModelStats>
  totals: Totals
}

export const createModelBook = (): ModelBook => ({
  models: {},
  totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// A token count: a finite number of 0 or more, else 0.
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

// Reads a `turn.step` response's `usage`; anything that is not usage is null.
// Never throws.
export function usageFrom(value: unknown): Usage | null {
  if (!isRecord(value)) return null
  if (typeof value.model !== 'string' || value.model === '') return null

  return {
    input: count(value.input_tokens),
    output: count(value.output_tokens),
    cacheRead: count(value.cache_read_input_tokens),
    cacheWrite: count(value.cache_creation_input_tokens),
    model: value.model,
  }
}

// Counted under the model that answered; a step with no response is counted
// under the model it asked for, with no tokens.
export function noteStep(book: ModelBook, step: Step): ModelBook {
  const key = step.usage?.model ?? step.requested
  const was = book.models[key]
  const used = step.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

  return {
    models: {
      ...book.models,
      [key]: {
        requests: (was?.requests ?? 0) + 1,
        input: (was?.input ?? 0) + used.input,
        output: (was?.output ?? 0) + used.output,
        cacheRead: (was?.cacheRead ?? 0) + used.cacheRead,
        cacheWrite: (was?.cacheWrite ?? 0) + used.cacheWrite,
        totalMs: (was?.totalMs ?? 0) + step.ms,
        slowestMs: Math.max(was?.slowestMs ?? 0, step.ms),
        lastMs: step.ms,
        lastAt: step.at,
        lastEffort: step.effort === undefined ? (was?.lastEffort ?? null) : String(step.effort),
      },
    },
    totals: {
      input: book.totals.input + used.input,
      output: book.totals.output + used.output,
      cacheRead: book.totals.cacheRead + used.cacheRead,
      cacheWrite: book.totals.cacheWrite + used.cacheWrite,
    },
  }
}

// The part of all input the cache served (0 to 1); null when there was none.
export function cacheShare(totals: Totals): number | null {
  const all = totals.input + totals.cacheRead + totals.cacheWrite

  return all === 0 ? null : totals.cacheRead / all
}

const span = (ms: number): string => (ms < 1_000 ? `${Math.round(ms)} ms` : `${Number((ms / 1_000).toFixed(1))} s`)
const percent = (share: number | null): string => (share === null ? 'no input yet' : `${Math.round(share * 100)}%`)

// The hover of a model's Node.
export function hoverForModel(model: string, book: ModelBook): string {
  const stats = book.models[model]
  if (stats === undefined) return `${model}: no requests yet`

  return [
    `${model}: ${stats.requests} ${stats.requests === 1 ? 'request' : 'requests'}`,
    `in ${stats.input}, out ${stats.output}`,
    `cache ${percent(cacheShare(stats))}`,
    ...(stats.lastEffort === null ? [] : [`effort ${stats.lastEffort}`]),
    `slowest ${span(stats.slowestMs)}, last ${span(stats.lastMs)}`,
  ].join('; ')
}

// The hover of the token total in the drawing.
export function hoverForTotals(book: ModelBook): string {
  const { input, output, cacheRead, cacheWrite } = book.totals

  return [
    'Tokens this session',
    `in ${input}, out ${output}`,
    `cache read ${cacheRead}, cache write ${cacheWrite}`,
    `cache ${percent(cacheShare(book.totals))}`,
  ].join('; ')
}

// The token total as one line for the corner of the drawing, for example
// `Tokens in 1.2M · out 84k · cache 91%`; null until a request has reported tokens.
export function totalsLine(book: ModelBook): string | null {
  const { input, output, cacheRead, cacheWrite } = book.totals
  if (input + output + cacheRead + cacheWrite === 0) return null
  const share = cacheShare(book.totals)

  return `Tokens in ${tokenText(input)} · out ${tokenText(output)}${share === null ? '' : ` · cache ${Math.round(share * 100)}%`}`
}

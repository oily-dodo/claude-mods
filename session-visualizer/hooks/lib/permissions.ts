// What the permission checks decided, for the Permissions Lane. Pure: the
// wiring reads the verdict after `await next(e)` on `tool.check` and hands it
// here. Nothing in this file touches the engine.

export type Decision = 'allow' | 'ask' | 'deny'

// Longest reason or rule kept. A reason can quote a command, so only its
// start is stored.
export const REASON_CHARS = 80

export type Verdict = {
  decision: Decision
  reason?: string
  rule?: string
}

export type PermStats = {
  allows: number
  asks: number
  denies: number
  lastVerdict: Decision
  lastAt: number
  lastReason: string | null
  lastRule: string | null
}

// The whole record: plain data, kept in `$.state`.
export type PermBook = { tools: Record<string, PermStats> }

export const createPermBook = (): PermBook => ({ tools: {} })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const cut = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value.slice(0, REASON_CHARS) : undefined

// One Node per tool; an MCP tool (`mcp__<server>__<tool>`) is its server, as
// in the MCP Lane.
export function permKey(tool: string): string {
  if (tool === '') return 'tool'
  if (tool.startsWith('mcp__')) {
    const server = tool.split('__')[1]

    return server === undefined || server === '' ? 'MCP' : server
  }

  return tool
}

// Reads a `tool.check` result; anything that is not a verdict is null.
// Never throws.
export function verdictFrom(value: unknown): Verdict | null {
  if (!isRecord(value)) return null
  const decision = value.decision
  if (decision !== 'allow' && decision !== 'ask' && decision !== 'deny') return null
  const reason = cut(value.reason)
  const rule = cut(value.rule)

  return {
    decision,
    ...(reason === undefined ? {} : { reason }),
    ...(rule === undefined ? {} : { rule }),
  }
}

export function notePermission(book: PermBook, seen: { tool: string; at: number } & Verdict): PermBook {
  const key = permKey(seen.tool)
  const was = book.tools[key]

  return {
    tools: {
      ...book.tools,
      [key]: {
        allows: (was?.allows ?? 0) + (seen.decision === 'allow' ? 1 : 0),
        asks: (was?.asks ?? 0) + (seen.decision === 'ask' ? 1 : 0),
        denies: (was?.denies ?? 0) + (seen.decision === 'deny' ? 1 : 0),
        lastVerdict: seen.decision,
        lastAt: seen.at,
        lastReason: seen.reason ?? null,
        lastRule: seen.rule ?? null,
      },
    },
  }
}

// The worst verdict a tool has seen: it tints the tool's Node.
export function tintOf(stats: PermStats | undefined): Decision {
  if (stats === undefined) return 'allow'
  if (stats.denies > 0) return 'deny'
  if (stats.asks > 0) return 'ask'

  return 'allow'
}

// The hover of a tool's Node.
export function hoverForTool(key: string, book: PermBook): string {
  const stats = book.tools[key]
  if (stats === undefined) return `${key}: no calls yet`

  return [
    `${key}: ${stats.allows} allowed, ${stats.asks} asked, ${stats.denies} denied`,
    `last: ${stats.lastVerdict}`,
    ...(stats.lastReason === null ? [] : [stats.lastReason]),
    ...(stats.lastRule === null ? [] : [`rule ${stats.lastRule}`]),
  ].join('; ')
}

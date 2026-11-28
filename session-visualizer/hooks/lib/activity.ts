import { labelFor } from './labels'
import type { Lane } from './types'

// The part of a `tool.call` event this mod reads: the tool, the call's id, the
// tool's arguments beside them, and `agentId` when a subagent made the call.
export type ToolCall = {
  tool: string
  tool_use_id: string
  agentId?: string
  [argument: string]: unknown
}

// One observed thing the session did. It holds only the sanitized label and
// hover text, never the raw input, so nothing sensitive is kept in memory.
export type Activity = {
  id: string
  agentId: string | null
  lane: Lane
  key: string
  label: string
  hover: string
}

export function toActivity(call: ToolCall): Activity | null {
  const seen = describe(call)
  if (seen === null) return null

  const shown = labelFor(seen.lane, seen.raw)

  return {
    id: call.tool_use_id,
    agentId: call.agentId ?? null,
    lane: seen.lane,
    // A file is told apart by its full path; everything else by its label.
    key: seen.lane === 'Files' ? shown.hover : shown.label,
    ...shown,
  }
}

// Which Lane a call belongs to, and the one raw argument its label is made
// from. Tools this mod does not draw return null.
function describe(call: ToolCall): { lane: Lane; raw: string } | null {
  // An argument counts only if it is non-empty text: a call missing it, or
  // carrying something else, is ignored instead of shown as "undefined".
  const text = (name: string): string | null => {
    const value = call[name]
    return typeof value === 'string' && value !== '' ? value : null
  }
  const pick = (lane: Lane, raw: string | null) =>
    raw === null ? null : { lane, raw }

  switch (call.tool) {
    case 'Read':
    case 'Edit':
    case 'Write':
      return pick('Files', text('file_path'))
    case 'Bash':
      return pick('Shell', text('command'))
    case 'WebFetch':
      return pick('Web', text('url'))
    case 'WebSearch':
      // The query is the person's own words: only the fact of a search is shown.
      return { lane: 'Web', raw: 'search' }
    case 'Skill':
      return pick('Skills', text('skill'))
    case 'Agent':
      return { lane: 'Agents', raw: text('subagent_type') ?? 'Agent' }
    default:
      // An MCP tool is named `mcp__<server>__<tool>`: only the server is shown.
      if (call.tool.startsWith('mcp__')) {
        return { lane: 'MCP', raw: call.tool.split('__')[1] ?? 'MCP' }
      }

      return null
  }
}

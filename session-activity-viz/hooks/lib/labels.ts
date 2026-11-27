import type { Lane } from './types'

export type Label = { label: string; hover: string }

// What a Node shows on screen (`label`) and on hover (`hover`) for one raw
// detail of an Activity. Pure: no engine calls.
export function labelFor(lane: Lane, raw: string): Label {
  if (lane === 'Web') {
    const domain = domainOf(raw)
    return { label: domain, hover: domain }
  }

  if (lane === 'Model') {
    // An allow-list: only text shaped like a model id is ever shown, so a
    // prompt that reaches here by mistake can never be displayed.
    const name = /^claude-[a-z0-9.-]+$/i.test(raw) ? raw : 'Model'
    return { label: name, hover: name }
  }

  if (lane === 'Shell') {
    const program = programOf(raw)
    return { label: program, hover: program }
  }

  if (lane === 'Files') {
    return { label: raw.split('/').pop() ?? raw, hover: raw }
  }

  // Hooks, MCP, Agents, Skills and Permissions: a name or nothing. Anything
  // with spaces, slashes or other free text falls back to the Lane's own name.
  const name = /^[\w.:@-]+$/.test(raw) ? raw : lane
  return { label: name, hover: name }
}

// Only the program's own name: leading `NAME=value` assignments are skipped
// (they often carry secrets), and nothing after the program is kept.
function programOf(raw: string): string {
  const words = raw.trim().split(/\s+/)
  const program = words.find(word => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))

  return program?.split('/').pop() || 'shell'
}

// Only the host: no scheme, credentials, port, path, query or fragment. Parsed
// by hand because the mod runs without a browser or Node `URL`.
function domainOf(raw: string): string {
  const withoutScheme = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  const authority = withoutScheme.split(/[/?#]/)[0] ?? ''
  const host = authority.slice(authority.lastIndexOf('@') + 1)

  return host.replace(/:\d*$/, '')
}

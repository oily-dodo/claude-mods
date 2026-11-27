import { expect, test } from 'claude-code/testing'

import { toActivity } from './activity'

test('reading a file is a Files activity keyed by its full path', () => {
  expect(
    toActivity({ tool: 'Read', tool_use_id: 't1', file_path: '/p/src/app.ts' }),
  ).toEqual({
    id: 't1',
    agentId: null,
    lane: 'Files',
    key: '/p/src/app.ts',
    label: 'app.ts',
    hover: '/p/src/app.ts',
  })
})

test('a shell command is a Shell activity that keeps no argument anywhere', () => {
  const activity = toActivity({
    tool: 'Bash',
    tool_use_id: 't2',
    command: 'TOKEN=abc123 git push --force origin secret-branch',
    description: 'push my secret branch',
  })

  expect(activity).toMatchObject({ lane: 'Shell', key: 'git', label: 'git' })
  for (const secret of ['abc123', 'TOKEN', 'push', 'secret', 'origin']) {
    expect(JSON.stringify(activity)).not.toContain(secret)
  }
})

test('web tools are Web activities: a fetch shows its domain, a search shows no query', () => {
  const fetched = toActivity({
    tool: 'WebFetch',
    tool_use_id: 't3',
    url: 'https://docs.example.com/guide?apikey=XYZ',
    prompt: 'summarize my private notes',
  })
  expect(fetched).toMatchObject({ lane: 'Web', key: 'docs.example.com' })

  const searched = toActivity({
    tool: 'WebSearch',
    tool_use_id: 't4',
    query: 'my unreleased product codename',
  })
  expect(searched).toMatchObject({ lane: 'Web', key: 'search' })

  for (const secret of ['XYZ', 'apikey', 'private', 'codename', 'guide']) {
    expect(JSON.stringify([fetched, searched])).not.toContain(secret)
  }
})

test('MCP, skill and agent calls are shown by name only', () => {
  const mcp = toActivity({
    tool: 'mcp__github__create_issue',
    tool_use_id: 't5',
    title: 'my secret bug report',
  })
  const skill = toActivity({
    tool: 'Skill',
    tool_use_id: 't6',
    skill: 'ecc:tdd-workflow',
    args: 'with my private arguments',
  })
  const agent = toActivity({
    tool: 'Agent',
    tool_use_id: 't7',
    subagent_type: 'Explore',
    prompt: 'find my private keys',
  })

  expect(mcp).toMatchObject({ lane: 'MCP', key: 'github', label: 'github' })
  expect(skill).toMatchObject({ lane: 'Skills', key: 'ecc:tdd-workflow' })
  expect(agent).toMatchObject({ lane: 'Agents', key: 'Explore' })
  for (const secret of ['secret', 'private', 'bug report', 'keys']) {
    expect(JSON.stringify([mcp, skill, agent])).not.toContain(secret)
  }
})

test('a subagent call carries its agent id, and an undrawn tool is ignored', () => {
  const inSubagent = toActivity({
    tool: 'Read',
    tool_use_id: 't8',
    agentId: 'a1',
    file_path: '/p/x.ts',
  })
  expect(inSubagent?.agentId).toBe('a1')

  expect(toActivity({ tool: 'TodoWrite', tool_use_id: 't9', todos: [] })).toBeNull()
})

test('a call missing its expected argument is ignored, never shown as "undefined"', () => {
  expect(toActivity({ tool: 'Read', tool_use_id: 't10' })).toBeNull()
  expect(toActivity({ tool: 'Bash', tool_use_id: 't11', command: 42 })).toBeNull()
})

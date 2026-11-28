import { expect, test } from 'claude-code/testing'

import { labelFor } from './labels'

test('a file shows its name, with the full path on hover', () => {
  expect(labelFor('Files', '/Users/me/project/src/app.ts')).toEqual({
    label: 'app.ts',
    hover: '/Users/me/project/src/app.ts',
  })
})

test('a web address shows only its domain, on screen and on hover', () => {
  const raw = 'https://user:pass@api.example.com/bot123:SECRET/x?token=abc#frag'
  const shown = labelFor('Web', raw)

  expect(shown).toEqual({ label: 'api.example.com', hover: 'api.example.com' })
  for (const secret of ['pass', 'SECRET', 'token', 'abc', 'frag', 'user']) {
    expect(shown.label + shown.hover).not.toContain(secret)
  }
})

test('a shell command shows only its program, never arguments or assignments', () => {
  const raw = 'API_KEY=abc123 /usr/bin/git commit -m "my secret message"'
  const shown = labelFor('Shell', raw)

  expect(shown).toEqual({ label: 'git', hover: 'git' })
  for (const secret of ['API_KEY', 'abc123', 'commit', 'secret', '/usr']) {
    expect(shown.label + shown.hover).not.toContain(secret)
  }
})

test('the model lane shows a model id, and never anything that is not one', () => {
  expect(labelFor('Model', 'claude-sonnet-5-5')).toEqual({
    label: 'claude-sonnet-5-5',
    hover: 'claude-sonnet-5-5',
  })

  const prompt = labelFor('Model', 'Summarize my secret plans for the merger')
  expect(prompt).toEqual({ label: 'Model', hover: 'Model' })
})

test('name lanes show a name, and never free text', () => {
  expect(labelFor('Hooks', 'PreToolUse')).toEqual({
    label: 'PreToolUse',
    hover: 'PreToolUse',
  })

  for (const lane of ['Hooks', 'MCP', 'Agents', 'Skills', 'Permissions'] as const) {
    const shown = labelFor(lane, 'rm -rf my secret folder\nwith details')
    expect(shown).toEqual({ label: lane, hover: lane })
  }
})

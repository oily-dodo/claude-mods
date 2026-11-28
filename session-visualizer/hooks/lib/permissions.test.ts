import { expect, test } from 'claude-code/testing'

import { createPermBook, hoverForTool, notePermission, permKey, tintOf, verdictFrom } from './permissions'

const verdict = (over: Record<string, unknown> = {}) => ({
  tool: 'Bash',
  decision: 'allow' as const,
  at: 1_000,
  ...over,
})

test('permKey: a tool is its own name, an MCP tool is its server', () => {
  expect(permKey('Bash')).toBe('Bash')
  expect(permKey('mcp__github__create_issue')).toBe('github')
  expect(permKey('mcp__github__list_prs')).toBe('github')
  expect(permKey('mcp__')).toBe('MCP')
  expect(permKey('')).toBe('tool')
})

test('verdictFrom: reads the engine verdict and refuses anything else', () => {
  expect(verdictFrom({ decision: 'deny', reason: 'no', rule: 'Bash(rm:*)' })).toEqual({
    decision: 'deny',
    reason: 'no',
    rule: 'Bash(rm:*)',
  })
  expect(verdictFrom({ decision: 'ask' })?.decision).toBe('ask')
  expect(verdictFrom({ decision: 'maybe' })).toBeNull()
  expect(verdictFrom(null)).toBeNull()
  expect(verdictFrom('allow')).toBeNull()
})

test('verdictFrom: a long reason is cut so no command text is kept whole', () => {
  const read = verdictFrom({ decision: 'deny', reason: 'x'.repeat(500) })
  expect((read?.reason ?? '').length).toBeLessThanOrEqual(80)
})

test('notePermission: counts each verdict per tool and keeps the last one', () => {
  let book = createPermBook()
  book = notePermission(book, verdict())
  book = notePermission(book, verdict({ decision: 'ask', at: 2_000, reason: 'needs you' }))
  book = notePermission(book, verdict({ decision: 'deny', at: 3_000, reason: 'blocked', rule: 'Bash(rm:*)' }))
  const bash = book.tools.Bash
  expect(bash?.allows).toBe(1)
  expect(bash?.asks).toBe(1)
  expect(bash?.denies).toBe(1)
  expect(bash?.lastVerdict).toBe('deny')
  expect(bash?.lastReason).toBe('blocked')
  expect(bash?.lastRule).toBe('Bash(rm:*)')
  expect(bash?.lastAt).toBe(3_000)
})

test('notePermission: MCP tools from one server share a Node', () => {
  let book = createPermBook()
  book = notePermission(book, verdict({ tool: 'mcp__github__a' }))
  book = notePermission(book, verdict({ tool: 'mcp__github__b' }))
  expect(Object.keys(book.tools)).toEqual(['github'])
  expect(book.tools.github?.allows).toBe(2)
})

test('notePermission never changes the book it was given', () => {
  const book = createPermBook()
  const before = JSON.stringify(book)
  notePermission(book, verdict())
  expect(JSON.stringify(book)).toBe(before)
})

test('tintOf: the worst verdict the tool has seen', () => {
  let book = createPermBook()
  book = notePermission(book, verdict())
  expect(tintOf(book.tools.Bash)).toBe('allow')
  book = notePermission(book, verdict({ decision: 'ask' }))
  expect(tintOf(book.tools.Bash)).toBe('ask')
  book = notePermission(book, verdict({ decision: 'deny' }))
  expect(tintOf(book.tools.Bash)).toBe('deny')
  expect(tintOf(undefined)).toBe('allow')
})

test('hoverForTool: counts, the last verdict, and what decided it', () => {
  let book = createPermBook()
  book = notePermission(book, verdict())
  book = notePermission(book, verdict({ decision: 'deny', reason: 'blocked', rule: 'Bash(rm:*)' }))
  const text = hoverForTool('Bash', book)
  expect(text).toContain('Bash')
  expect(text).toContain('1 allowed')
  expect(text).toContain('1 denied')
  expect(text).toContain('last: deny')
  expect(text).toContain('blocked')
  expect(text).toContain('Bash(rm:*)')
})

test('hoverForTool: a tool not seen yet says so instead of throwing', () => {
  expect(hoverForTool('Read', createPermBook())).toContain('no calls yet')
})

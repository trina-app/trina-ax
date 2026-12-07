// The line about an attached Claude Code session summary (docs/AGENTS/plan/20261207-0954-continue-claude-session.md):
// only where the terminal tools are offered, and never for a sub-agent.
import { expect, test } from 'bun:test'
import { environmentSection, TERMINAL_CLAUDE_SESSION_RULE } from '../../server/src/chat/prompt'

test('with the terminal tools only', () => {
  expect(environmentSection('selfhost', false, true)).toContain(TERMINAL_CLAUDE_SESSION_RULE)
  expect(environmentSection('selfhost', false, false)).not.toContain('claude-code-session.txt')
  expect(environmentSection('selfhost', true, true)).not.toContain('claude-code-session.txt')
  expect(TERMINAL_CLAUDE_SESSION_RULE).toContain('never clone the repository onto the team server')
})

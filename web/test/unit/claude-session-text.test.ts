// The text a Claude Code session's summary becomes before the person reviews it (lib/claudeSessionText.ts;
// docs/AGENTS/plan/20261207-0954-continue-claude-session.md).
import { expect, test } from 'bun:test'
import { claudeSessionText, recentSession, sessionLabel, type ClaudeSessionInfo, type ClaudeSessionSummary } from '../../src/lib/claudeSessionText'

const L = { title: 'Session', goal: 'Goal', files: 'Files changed', commands: 'Last commands', stopped: 'Where it stopped', branch: 'Branch', truncated: 'Parts were left out.' }
const summary = (o: Partial<ClaudeSessionSummary> = {}): ClaudeSessionSummary => ({
  id: 's1', title: 'Fix login', goal: 'Make the login page accept email', files: ['src/login.ts', 'src/form.tsx'], commands: ['bun test', 'git status'],
  lastState: 'Tests pass; the form still needs a label.', branch: 'fix/login', startedAt: '2026-12-07T08:00:00Z', updatedAt: '2026-12-07T09:00:00Z',
  compactions: 0, truncated: false, ...o,
})

test('every part, labelled, in order', () => {
  expect(claudeSessionText(summary(), L)).toBe([
    'Session: Fix login',
    'Goal:\nMake the login page accept email',
    'Branch: fix/login',
    'Files changed:\n- src/login.ts\n- src/form.tsx',
    'Last commands:\n- bun test\n- git status',
    'Where it stopped:\nTests pass; the form still needs a label.',
  ].join('\n\n'))
})

test('empty parts are left out; truncated says so', () => {
  const s = claudeSessionText(summary({ title: null, goal: '  ', files: [], commands: [], lastState: null, branch: null, truncated: true }), L)
  expect(s).toBe('(Parts were left out.)')
})

const info = (id: string, updatedAt: string, o: Partial<ClaudeSessionInfo> = {}): ClaudeSessionInfo =>
  ({ id, title: null, firstPrompt: null, startedAt: null, updatedAt, branch: null, source: 'cli', sizeBytes: 1, ...o })

test('recent: the newest within 24 h, else none', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  expect(recentSession([info('a', '2026-12-07T10:00:00Z'), info('b', '2026-12-07T11:00:00Z'), info('c', '2026-12-05T11:00:00Z')], now)?.id).toBe('b')
  expect(recentSession([info('c', '2026-12-05T11:00:00Z'), info('d', 'not a date')], now)).toBeNull()
})

test('label: title, else first prompt on one line, else the fallback', () => {
  expect(sessionLabel({ title: 'Fix login', firstPrompt: 'x' }, '-')).toBe('Fix login')
  expect(sessionLabel({ title: null, firstPrompt: 'fix\n  the login' }, '-')).toBe('fix the login')
  expect(sessionLabel({ title: null, firstPrompt: 'x'.repeat(100) }, '-')).toHaveLength(80)
  expect(sessionLabel({ title: '', firstPrompt: null }, '-')).toBe('-')
})

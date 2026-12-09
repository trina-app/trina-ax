// The sub-agents of a Local Claude Code turn, read from the CLI's stream-json lines
// (docs/decisions/20261209-folder-panel-agents.md; desktop/src/common/sub-agents.ts)
import { describe, expect, test } from 'bun:test'
import { elapsedParts, SUB_AGENT_TITLE_MAX, SUB_AGENTS_MAX, SubAgentTracker, subAgentsOf, subAgentTitle } from '../../desktop/src/common/sub-agents'

const call = (id: string, input: Record<string, unknown>, name = 'Agent', parent: string | null = null) =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] }, parent_tool_use_id: parent })
const result = (id: string, o: { error?: boolean; toolUseResult?: unknown } = {}) =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: o.error ?? false, content: 'x' }] }, parent_tool_use_id: null, ...(o.toolUseResult !== undefined ? { tool_use_result: o.toolUseResult } : {}) })

describe('SubAgentTracker', () => {
  test('an Agent call starts a row; its result ends it; the CLI\'s other lines change nothing', () => {
    const t = new SubAgentTracker()
    expect(t.push(JSON.stringify({ type: 'system', subtype: 'init' }), 1)).toBe(false)
    expect(t.push('not json', 1)).toBe(false)
    expect(t.push(call('toolu_1', { description: 'Find the login page', prompt: 'p', subagent_type: 'Explore' }), 1000)).toBe(true)
    // a plain tool call is no sub-agent
    expect(t.push(call('toolu_2', { command: 'ls' }, 'Bash'), 1100)).toBe(false)
    expect(t.list()).toEqual([{ id: 'toolu_1', title: 'Find the login page', status: 'running', startedAt: 1000 }])
    // the same call again (the CLI repeats a message): no second row
    expect(t.push(call('toolu_1', { description: 'again' }), 1200)).toBe(false)
    // a result of another call
    expect(t.push(result('toolu_2'), 1300)).toBe(false)
    expect(t.push(result('toolu_1'), 5000)).toBe(true)
    expect(t.list()[0]).toMatchObject({ status: 'done', endedAt: 5000 })
    // ended once
    expect(t.push(result('toolu_1', { error: true }), 6000)).toBe(false)
  })

  test('Task (older CLIs), the type when there is no description, a sub-agent\'s own sub-agent, failures', () => {
    const t = new SubAgentTracker()
    t.push(call('toolu_a', { subagent_type: 'general-purpose' }, 'Task'), 1)
    t.push(call('toolu_b', { description: 'Child' }, 'Agent', 'toolu_a'), 2)
    // a parent the list does not have is not named
    t.push(call('toolu_c', { description: 'Orphan' }, 'Agent', 'toolu_zzz'), 3)
    t.push(result('toolu_b', { error: true }), 4)
    t.push(result('toolu_c', { toolUseResult: { status: 'interrupted' } }), 5)
    const l = t.list()
    expect(l.map((r) => [r.id, r.title, r.parentId, r.status])).toEqual([
      ['toolu_a', 'general-purpose', undefined, 'running'],
      ['toolu_b', 'Child', 'toolu_a', 'failed'],
      ['toolu_c', 'Orphan', undefined, 'failed'],
    ])
    // the process ended: what still ran ends with it
    expect(t.end(false, 9)).toBe(true)
    expect(t.list()[0]).toMatchObject({ status: 'failed', endedAt: 9 })
    expect(t.end(true, 10)).toBe(false)
  })

  test('capped: at most 20 rows, titles cut at 120 characters on one line, odd ids left out', () => {
    const t = new SubAgentTracker()
    for (let i = 0; i < SUB_AGENTS_MAX + 5; i++) t.push(call(`toolu_${i}`, { description: `Task ${i}` }), i)
    expect(t.list()).toHaveLength(SUB_AGENTS_MAX)
    expect(t.list().at(-1)!.id).toBe(`toolu_${SUB_AGENTS_MAX - 1}`)
    const u = new SubAgentTracker()
    u.push(call('toolu_long', { description: `line one\nline\ttwo ${'x'.repeat(300)}` }), 1)
    const title = u.list()[0]!.title
    expect([...title]).toHaveLength(SUB_AGENT_TITLE_MAX)
    expect(title.startsWith('line one line two x')).toBe(true)
    expect(title.endsWith('…')).toBe(true)
    expect(u.push(call('../../etc', { description: 'x' }), 1)).toBe(false)
    expect(u.push(call('a'.repeat(101), { description: 'x' }), 1)).toBe(false)
    expect(subAgentTitle('\u0007bell\u2028sep')).toBe('bell sep')
    expect(subAgentTitle(42)).toBe('')
  })
})

describe('subAgentsOf (the list checked again across IPC)', () => {
  test('keeps the right shape only, capped', () => {
    expect(subAgentsOf(null)).toEqual([])
    expect(subAgentsOf([{ id: 'a', title: 't', status: 'running', startedAt: 1 }, { id: 'b', title: 'u', status: 'weird', startedAt: 1 }, { id: 'c', status: 'done', startedAt: 'x' }, { id: 'a', title: 'dup', status: 'done', startedAt: 2 }, { id: 'd', title: 'kid', parentId: 'a', status: 'done', startedAt: 3, endedAt: 4 }, { id: 'e', title: 'k', parentId: 'nope', status: 'done', startedAt: 3 }])).toEqual([
      { id: 'a', title: 't', status: 'running', startedAt: 1 },
      { id: 'd', title: 'kid', parentId: 'a', status: 'done', startedAt: 3, endedAt: 4 },
      { id: 'e', title: 'k', status: 'done', startedAt: 3 },
    ])
    expect(subAgentsOf(Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, title: '', status: 'done', startedAt: 1 })))).toHaveLength(SUB_AGENTS_MAX)
  })
})

test('elapsed time as T3 Code\'s compact form', () => {
  expect(elapsedParts(42_000)).toEqual({ unit: 's', n: '42' })
  expect(elapsedParts(5 * 60_000 + 30_000)).toEqual({ unit: 'm', n: '5' })
  expect(elapsedParts(90 * 60_000)).toEqual({ unit: 'h', n: '1.5' })
  expect(elapsedParts(12 * 60 * 60_000)).toEqual({ unit: 'h', n: '12' })
  expect(elapsedParts(-5)).toEqual({ unit: 's', n: '0' })
})

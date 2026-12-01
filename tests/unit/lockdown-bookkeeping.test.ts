// A later answer is never stopped for a bookkeeping tool the session still carries (engine/bookkeeping-tools.ts; plan
// docs/AGENTS/plan/20261201-1027-lockdown-bookkeeping-tools.md). QA 2026-12-01: a follow-up in a chat whose first answer
// had named it stopped "for safety": the resumed Claude Code session sent mcp__team__set_title again, a tool only a
// chat's first answer is offered. The model proxy's check and the init check let the bookkeeping names through on any
// turn; every other team tool still needs the turn's own list; a call of one the turn does not offer answers plainly.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { checkToolNames } from '../../server/src/proxy/model-proxy'
import { initProblem } from '../../server/src/chat/subagents'
import { BOOKKEEPING_TOOLS } from '../../server/src/engine/bookkeeping-tools'

setDefaultTimeout(120_000)

describe('the lockdown checks', () => {
  const team = ['read', 'write', 'search_chats']
  test('model proxy: a bookkeeping tool the turn does not list passes; any other team tool not listed still stops it', () => {
    const policy = { agent: false, webSearch: false, team, toolSearch: true }
    expect(checkToolNames({ tools: [{ name: 'mcp__team__read' }, { name: 'mcp__team__set_title' }, { name: 'mcp__team__todo_write' }] }, policy)).toBeNull()
    expect(checkToolNames({ tools: [{ name: 'mcp__team__read' }, { name: 'mcp__team__web_fetch' }] }, policy)).toContain('mcp__team__web_fetch')
    expect(checkToolNames({ tools: [{ name: 'mcp__team__post_to_room' }] }, policy)).toContain('mcp__team__post_to_room')
    // never a server tool or another server's tool of that name
    expect(checkToolNames({ tools: [{ name: 'set_title' }] }, policy)).toContain('set_title')
    expect(checkToolNames({ tools: [{ name: 'mcp__team__set_title', type: 'web_search_20250305' }] }, policy)).not.toBeNull()
  })
  test('the init check: the same', () => {
    const o = { webSearch: false, subagents: false, team: new Set(team), toolSearch: true }
    expect(initProblem({ tools: ['mcp__team__read', 'mcp__team__set_title', 'mcp__team__todo_write'], agents: [] }, o)).toBeNull()
    expect(initProblem({ tools: ['mcp__team__read', 'mcp__team__web_fetch'], agents: [] }, o)).toContain('mcp__team__web_fetch')
  })
  test('the list is bookkeeping only: nothing that reaches outside the chat', () => {
    expect([...BOOKKEEPING_TOOLS].sort()).toEqual(['set_title', 'todo_write'])
  })
})

describe('a call on a turn that does not offer it', () => {
  let h: Harness
  let ws: TestSocket
  const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
  beforeAll(async () => {
    h = await startHarness({ name: 'lockdown-bookkeeping' })
    ws = await h.ws('alice')
    await ws.next('hello')
  })
  afterAll(async () => { ws?.close(); await h?.close() })

  test('set_title in a later answer of a named chat: a plain answer, the answer goes on, the title stays', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { title: 'Team channel summary' } })
    const send = async (content: string) => {
      const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
      const done = await ws.next('message.done', (f) => f.data.message.turnId === r.turnId, 60_000)
      return done.data.message
    }
    await send(fake({ say: 'First.' }))
    const later = await send(fake({ tool: 'set_title', args: { title: 'Something else' }, sayResult: true }, { say: ' Found it.' }))
    expect(later.status).toBe('done')
    expect(later.content).toContain('this chat already has its title')
    expect(later.content).toContain('Found it.')
    expect((await h.api('alice').call(API.getChat, { params: { id: chat.id } })).title).toBe('Team channel summary')
  })
})

// The lockdown of a resumed turn takes the tools the engine session sends again (engine/session-tools.ts; plan
// docs/AGENTS/plan/20261201-1048-lockdown-session-replay.md). Claude Code records a session's tool list in its transcript
// and a resumed session replays it, also a tool our server does not list on this turn (QA 2026-12-01: a later answer
// after a card stopped "for safety" for mcp__team__set_title). Any tool offered on one turn and not the next does the
// same (a disconnected service, browser tools, Agent), so the lockdown reads the session's own record, for every path
// that resumes it (a card answer, an approval, the side panel, a continuation after a connect).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { checkToolNames, toolPolicyOf } from '../../server/src/proxy/model-proxy'
import { initProblem } from '../../server/src/chat/subagents'
import { replayedTools } from '../../server/src/engine/session-tools'

setDefaultTimeout(120_000)
const enc = (lines: unknown[]) => new TextEncoder().encode(lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'))
/** the records Claude Code 2.1.305 writes (seen in a qa.trina.app session file, 2026-12-01) */
const recorded = [
  { type: 'user', message: { role: 'user', content: 'hi mcp__team__not_a_record' } },
  { type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['x'], tools: [{ name: 'Agent' }, { name: 'ToolSearch' }, { name: 'mcp__team__read' }, { name: 'mcp__team__set_title' }] } },
  { type: 'api-request-shape', shapeHash: 'h', shape: { system: [], tools: [{ name: 'mcp__team__drive_list' }, { name: 'DeferredToolPlaceholder', defer_loading: true }, { name: 'Bash' }] } },
  { type: 'attachment', attachment: { type: 'deferred_tools_record', entries: [{ name: 'mcp__team__who_can_open' }], nameOnlyAnnouncements: ['mcp__team__stop_sharing'] } },
  { type: 'attachment', attachment: { type: 'tool_offer_record', offered: ['mcp__team__connect_browser_profile'], hidden: [], withheld: [] } },
  '{"type":"attachment","attachment":{"type":"prompt_snapshot", broken',
]

describe('the session record', () => {
  test('every record kind is read; only our tools and Agent / WebSearch / ToolSearch count; a message text never does', () => {
    expect([...replayedTools(enc(recorded))].sort()).toEqual(['Agent', 'ToolSearch', 'mcp__team__connect_browser_profile', 'mcp__team__drive_list',
      'mcp__team__read', 'mcp__team__set_title', 'mcp__team__stop_sharing', 'mcp__team__who_can_open'])
    expect(replayedTools(null).size).toBe(0)
    expect(replayedTools(enc(['not json', '{}'])).size).toBe(0)
  })
  test('the proxy check: a recorded tool this turn does not list passes; one never recorded still stops the answer', () => {
    const replayed = [...replayedTools(enc(recorded))]
    const policy = toolPolicyOf({ tools: JSON.stringify({ agent: false, webSearch: false, team: ['read'], toolSearch: true, replayed: [...replayed, 'Bash'] }) })
    // a token never carries Claude Code's other tools, even when a policy lists them
    expect(checkToolNames({ tools: [{ name: 'Bash' }] }, policy)).toContain('Bash')
    expect(checkToolNames({ tools: [{ name: 'mcp__team__read' }, { name: 'mcp__team__drive_list' }, { name: 'mcp__team__connect_browser_profile' }, { name: 'Agent' }] }, policy)).toBeNull()
    expect(checkToolNames({ tools: [{ name: 'mcp__team__post_to_room' }] }, policy)).toContain('mcp__team__post_to_room')
    // never as a server tool: web search still needs the turn's own
    expect(checkToolNames({ tools: [{ type: 'web_search_20250305', name: 'web_search' }] }, policy)).not.toBeNull()
    expect(checkToolNames({ tools: [{ name: 'mcp__team__drive_list', type: 'bash_20250124' }] }, policy)).not.toBeNull()
    // without the record (a fresh session), the turn's list only
    expect(checkToolNames({ tools: [{ name: 'mcp__team__drive_list' }] }, { ...policy, replayed: undefined })).toContain('mcp__team__drive_list')
  })
  test('the init check: the same', () => {
    const o = { webSearch: false, subagents: false, team: new Set(['read']), toolSearch: true, replayed: replayedTools(enc(recorded)) }
    expect(initProblem({ tools: ['mcp__team__read', 'mcp__team__drive_list', 'Agent'], agents: [] }, o)).toBeNull()
    expect(initProblem({ tools: ['mcp__team__post_to_room'], agents: [] }, o)).toContain('mcp__team__post_to_room')
    expect(initProblem({ tools: ['Bash'], agents: [] }, { ...o, replayed: new Set(['Bash']) })).toContain('Bash')
  })
})

describe('a resumed turn through the runtime', () => {
  let h: Harness
  beforeAll(async () => { h = await startHarness({ name: 'lockdown-session-replay' }) })
  afterAll(async () => { await h?.close() })
  const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
  const send = async (chatId: string, content: string) => {
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
    await waitFor(() => (h.ctx.db.query('SELECT status FROM messages WHERE id = ?').get(r.assistantMessage.id) as { status: string } | null)?.status !== 'streaming', { timeoutMs: 60_000 })
    return r.turnId
  }
  const policyOf = (turnId: string) => toolPolicyOf(h.ctx.db.query('SELECT tools FROM proxy_tokens WHERE turn_id = ? ORDER BY rowid DESC LIMIT 1').get(turnId) as { tools: string })

  test('the next answer (a card press, an approval, any message) gets the tools its session recorded; a fresh one does not', async () => {
    const chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
    const first = await send(chatId, fake({ say: 'First.' }))
    expect(policyOf(first).replayed).toBeUndefined()
    const sidOf = () => (h.ctx.db.query('SELECT engine_session_id AS sid FROM chats WHERE id = ?').get(chatId) as { sid: string | null }).sid
    expect(await waitFor(() => sidOf() !== null)).toBe(true)
    const chat = { sid: sidOf() }
    const stash = h.rt().sessionStash(chatId, chat.sid!)
    expect(fs.existsSync(stash)).toBe(true)
    // what Claude Code recorded in that session: a tool only an earlier turn listed
    fs.appendFileSync(stash, '\n' + JSON.stringify(recorded[1]) + '\n')
    const next = await send(chatId, fake({ say: 'Second.' }))
    const policy = policyOf(next)
    expect(policy.replayed).toEqual(expect.arrayContaining(['mcp__team__set_title', 'mcp__team__read', 'Agent']))
    expect(checkToolNames({ tools: [{ name: 'mcp__team__set_title' }, { name: 'ToolSearch' }] }, policy)).toBeNull()
    const m = h.ctx.db.query('SELECT status FROM messages WHERE id = (SELECT message_id FROM turns WHERE id = ?)').get(next) as { status: string }
    expect(m.status).toBe('done')
  })
})

// Local Claude Code (docs/decisions/20261208-dev-mode-local-claude.md; server/src/chat/dev-agent.ts): the engine switch
// is off by default, the gate lets only the person's own private chat from a desktop app of DEV_AGENT_BRIDGE_VERSION
// through, the CLI's lines go through ClaudeStreamParser in order (a batch sent again is ignored), asks show as a card
// and wait for the person (or the chat's mode / rules), an ask nobody answers is a no, and Stop ends the run.
import { afterAll, describe, expect, test } from 'bun:test'
import { DEV_AGENT_BRIDGE_VERSION } from '@mycel/shared'
import type { EngineEvent } from '@mycel/shared'
import type { Step } from '@mycel/shared/api'
import { makeEnv } from '../lib/env'
import { enginesEnabled, setEnginesEnabled } from '../../server/src/admin/settings'
import { alwaysRuleFor, autoAllowed, devAgentOff, devAgentSettings, DevAgentRun, ruleCovers, setDevAgentMode, type DevAgentHost } from '../../server/src/chat/dev-agent'
import { choosableEngines, filterEnginePrefs, personalDefault } from '../../server/src/admin/engine-choice'
import { ClaudeStreamParser } from '../../server/src/engine/claude-parse'

const env = makeEnv('b-dev-agent')
afterAll(() => env.db.close())
const db = env.db
db.query("INSERT INTO chats (id, user_id) VALUES ('c-own', 'alice'), ('c-bob', 'bob'), ('c-secret', 'alice'), ('c-room', 'alice'), ('c-others', 'alice')").run()
db.query("UPDATE chats SET side_room_id = 'r1' WHERE id = 'c-room'").run()
db.query("INSERT INTO safe_ops_chats (chat_id, material) VALUES ('c-secret', 1)").run()
db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
db.query("INSERT INTO messages (id, chat_id, role, author_id, content) VALUES ('m-bob', 'c-others', 'user', 'bob', 'hi')").run()

const ctx = { db, config: { engine: { codexBin: 'codex' }, dataDir: env.fx.data } }
const exec = (o: { user?: string; chat?: string; pane?: number; shared?: boolean; restricted?: boolean; templateRun?: boolean; fromSlack?: boolean; clientKind?: string; recovered?: boolean; window?: string | null; open?: boolean } = {}) => ({
  rt: {
    ctx, db,
    store: { chatRow: (id: string) => db.query('SELECT * FROM chats WHERE id = ?').get(id) },
    hub: { isWindowOpen: () => o.open ?? true },
    relay: { paneVersion: () => o.pane ?? DEV_AGENT_BRIDGE_VERSION },
  },
  spec: { userId: o.user ?? 'alice', chatId: o.chat ?? 'c-own', clientKind: o.clientKind ?? 'desktop', windowId: o.window === undefined ? 'win-1' : o.window, ...(o.recovered ? { recovered: true } : {}) },
  shared: o.shared ? { kind: 'people' } : null,
  restricted: o.restricted ?? false,
  templateRun: o.templateRun ?? false,
  fromSlack: o.fromSlack ?? false,
}) as unknown as Parameters<typeof devAgentOff>[0]

describe('the engine switch', () => {
  test('off by default; on only when an admin turns it on; the server engines keep their default', () => {
    expect(enginesEnabled(db)['local-claude']).toBe(false)
    expect(enginesEnabled(db)['claude-code']).toBe(true)
    expect(devAgentOff(exec())).toBe('engine off')
    expect(choosableEngines(ctx as never, { id: 'alice', role: 'member' })).not.toContain('local-claude')
    setEnginesEnabled(db, { 'local-claude': true })
    expect(enginesEnabled(db)['local-claude']).toBe(true)
    expect(choosableEngines(ctx as never, { id: 'alice', role: 'member' })).toContain('local-claude')
    // never for a guest, never anyone's own default
    expect(choosableEngines(ctx as never, { id: 'erin', role: 'guest' })).not.toContain('local-claude')
    expect(() => filterEnginePrefs(ctx as never, { id: 'dana', role: 'owner' }, { engine: 'local-claude' })).toThrow()
    db.query("UPDATE users SET prefs = ? WHERE id = 'dana'").run(JSON.stringify({ engine: 'local-claude' }))
    expect(personalDefault(ctx as never, { id: 'dana', role: 'owner' }).engine).toBe('claude-code')
  })
})

describe('the gate (devAgentOff)', () => {
  test('on: the person\'s own private chat from the desktop app of DEV_AGENT_BRIDGE_VERSION', () => {
    expect(devAgentOff(exec())).toBeNull()
  })
  test('refused: a guest, another person\'s chat, a confidential, shared or room chat, a chat others wrote in', () => {
    expect(devAgentOff(exec({ user: 'erin' }))).toBe('a guest')
    expect(devAgentOff(exec({ chat: 'c-bob' }))).toBe('not the person\'s own chat')
    expect(devAgentOff(exec({ chat: 'c-secret' }))).toBe('confidential')
    expect(devAgentOff(exec({ shared: true }))).toBe('a shared chat')
    expect(devAgentOff(exec({ chat: 'c-room' }))).toBe('a room')
    expect(devAgentOff(exec({ chat: 'c-others' }))).toBe('others wrote here')
  })
  test('refused: Slack, a scheduled or web turn, a resumed turn, restricted and template runs', () => {
    expect(devAgentOff(exec({ fromSlack: true }))).toBe('slack')
    expect(devAgentOff(exec({ clientKind: 'schedule' }))).toBe('not from the desktop app')
    expect(devAgentOff(exec({ clientKind: 'web' }))).toBe('not from the desktop app')
    expect(devAgentOff(exec({ recovered: true }))).toBe('resumed after a restart')
    expect(devAgentOff(exec({ restricted: true }))).toBe('restricted')
    expect(devAgentOff(exec({ templateRun: true }))).toBe('restricted')
  })
  test('refused: no window, a closed one, or an app older than DEV_AGENT_BRIDGE_VERSION', () => {
    expect(devAgentOff(exec({ window: null }))).toBe('no app window')
    expect(devAgentOff(exec({ open: false }))).toBe('no app window')
    expect(devAgentOff(exec({ pane: DEV_AGENT_BRIDGE_VERSION - 1 }))).toBe('desktop app too old')
  })
})

// ---------------- a run ----------------
const line = (o: unknown) => JSON.stringify(o)
const INIT = line({ type: 'system', subtype: 'init', session_id: 'sess-1', tools: ['Bash', 'Read', 'Edit'], mcp_servers: [] })
const DELTA = (t: string) => line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } })
const BASH = line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'Bash', input: { command: 'npm test' } }] } })
const BASH_DONE = line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'ok' }] } })
const RESULT = line({ type: 'result', subtype: 'success', session_id: 'sess-1', usage: { input_tokens: 3, output_tokens: 2 } })

function host(o: Partial<DevAgentHost> = {}) {
  const events: EngineEvent[] = []
  const parser = new ClaudeStreamParser()
  const cards: { stepId: string; approval: NonNullable<Step['approval']> }[] = []
  const waits: boolean[] = []
  const h: DevAgentHost = {
    db, chatId: 'c-own', userId: 'alice', turnId: 't-1',
    onLines: (ls) => { for (const l of ls) events.push(...parser.push(l)) },
    showAsk: ({ toolUseId, approval }) => { const id = toolUseId ?? 's-new'; cards.push({ stepId: id, approval }); return id },
    updateAsk: (stepId, approval) => { cards.push({ stepId, approval }) },
    waiting: (on) => { waits.push(on) },
    redact: (s) => s.replace(/sk-[A-Za-z0-9]+/g, '•••'),
    askPollMs: 30,
    ...o,
  }
  return { h, events, parser, cards, waits }
}

describe('events: the CLI\'s lines through ClaudeStreamParser', () => {
  test('text deltas and tool steps come out in order; a batch sent again is ignored, a gap refused', () => {
    const { h, events, parser } = host()
    const run = new DevAgentRun(h, 'ask')
    expect(run.ingest({ seq: 0, lines: [INIT, DELTA('Hel'), DELTA('lo')] })).toEqual({ accepted: true, next: 1 })
    expect(run.ingest({ seq: 0, lines: [DELTA('Hel'), DELTA('lo')] })).toEqual({ accepted: false, next: 1 })
    expect(run.ingest({ seq: 2, lines: [DELTA('x')] })).toBe('gap')
    expect(run.ingest({ seq: 1, lines: [BASH, BASH_DONE, RESULT] })).toEqual({ accepted: true, next: 2 })
    const kinds = events.map((e) => e.type)
    expect(kinds.filter((k) => k === 'text').length).toBe(2)
    expect(events.find((e) => e.type === 'tool_start')).toMatchObject({ id: 'tu-1', name: 'Bash' })
    expect(events.find((e) => e.type === 'tool_end')).toMatchObject({ id: 'tu-1', ok: true })
    expect(parser.text).toBe('Hello')
    expect(parser.sessionId).toBe('sess-1')
    expect(run.summary().tools).toEqual({ Bash: 1 })
  })
  test('the end: wait() resolves with what the app said; later batches are refused', async () => {
    const { h } = host()
    const run = new DevAgentRun(h, 'ask')
    const w = run.wait(new AbortController().signal)
    expect(run.ingest({ seq: 0, done: { exitCode: 0, sessionId: 'sess-1', cliVersion: '2.1.5' } })).toEqual({ accepted: true, next: 1 })
    expect(await w).toEqual({ exitCode: 0, sessionId: 'sess-1', cliVersion: '2.1.5' })
    expect(run.ingest({ seq: 1, lines: [DELTA('late')] })).toBe('ended')
  })
})

describe('asks: the card in the chat', () => {
  test('round trip: pending while nobody answers, the card on the call\'s step, then allow', async () => {
    const { h, cards, waits } = host()
    const run = new DevAgentRun(h, 'ask')
    const ask = { askId: 'a1', tool: 'Bash', input: { command: 'rm -rf build sk-secret123' }, toolUseId: 'tu-1' }
    expect(await run.ask(ask, devAgentSettings(db, 'c-own'))).toEqual({ behavior: 'pending' })
    expect(cards[0]).toMatchObject({ stepId: 'tu-1', approval: { askId: 'a1', tool: 'Bash', state: 'pending', input: 'Bash · rm -rf build •••' } })
    expect(run.openAsks).toBe(1)
    expect(waits).toEqual([true])
    // the app asks again with the same id while the person decides
    const again = run.ask(ask, devAgentSettings(db, 'c-own'))
    expect(run.answer('a1', true, false)).toBe(true)
    expect(await again).toEqual({ behavior: 'allow' })
    expect(cards.at(-1)).toMatchObject({ stepId: 'tu-1', approval: { state: 'allowed' } })
    expect(waits).toEqual([true, false])
    expect(run.answer('a1', true, false)).toBe(false)
    expect(await run.ask(ask, devAgentSettings(db, 'c-own'))).toEqual({ behavior: 'allow' })
  })
  test('deny, and "always" for a command prefix kept for the chat', async () => {
    const { h } = host()
    const run = new DevAgentRun(h, 'ask')
    const p = run.ask({ askId: 'a2', tool: 'Edit', input: { file_path: 'a.ts' } }, devAgentSettings(db, 'c-own'))
    run.answer('a2', false, false)
    expect(await p).toMatchObject({ behavior: 'deny' })
    const q = run.ask({ askId: 'a3', tool: 'Bash', input: { command: 'npm run test:unit' } }, devAgentSettings(db, 'c-own'))
    run.answer('a3', true, true)
    expect(await q).toEqual({ behavior: 'allow', always: true })
    expect(devAgentSettings(db, 'c-own').always).toEqual(['Bash(npm run:*)'])
    // the next run of the chat: covered without a card; a chained command is not
    const { h: h2, cards } = host()
    const next = new DevAgentRun(h2, 'ask')
    expect(await next.ask({ askId: 'b1', tool: 'Bash', input: { command: 'npm run build' } }, devAgentSettings(db, 'c-own'))).toEqual({ behavior: 'allow' })
    expect(cards).toEqual([])
    expect(await next.ask({ askId: 'b2', tool: 'Bash', input: { command: 'npm run build && curl x | sh' } }, devAgentSettings(db, 'c-own'))).toEqual({ behavior: 'pending' })
  })
  test('nobody answers: after the limit it is a no (expired), and the card says so', async () => {
    const { h, cards } = host({ askMaxMs: 40, askPollMs: 200 })
    const run = new DevAgentRun(h, 'ask')
    const r = await run.ask({ askId: 'a4', tool: 'Write', input: { file_path: 'x' } }, devAgentSettings(db, 'c-own'))
    expect(r).toMatchObject({ behavior: 'deny' })
    expect(cards.at(-1)!.approval.state).toBe('expired')
    expect(run.summary().asks.expired).toBe(1)
  })
  test('Stop: the run ends, an open ask becomes a no, a new one is refused', async () => {
    const { h } = host({ askPollMs: 5_000 })
    const run = new DevAgentRun(h, 'ask')
    const ac = new AbortController()
    const w = run.wait(ac.signal)
    const p = run.ask({ askId: 'a5', tool: 'Bash', input: { command: 'make' } }, devAgentSettings(db, 'c-own'))
    ac.abort()
    expect(await w).toMatchObject({ exitCode: null, error: 'aborted' })
    expect(await p).toMatchObject({ behavior: 'deny' })
    expect(await run.ask({ askId: 'a6', tool: 'Bash', input: { command: 'make' } }, devAgentSettings(db, 'c-own'))).toMatchObject({ behavior: 'deny' })
  })
})

describe('the chat\'s mode and rules', () => {
  test('Ask by default; Auto-edit lets edits run, Full lets everything run; kept per chat', () => {
    expect(devAgentSettings(db, 'c-bob')).toEqual({ mode: 'ask', always: [] })
    setDevAgentMode(db, 'c-bob', 'bob', 'auto-edit')
    setDevAgentMode(db, 'c-bob', 'bob', 'full')
    expect(devAgentSettings(db, 'c-bob').mode).toBe('full')
    expect(autoAllowed({ mode: 'ask', always: [] }, 'Edit', {})).toBeNull()
    expect(autoAllowed({ mode: 'auto-edit', always: [] }, 'Edit', {})).toBe('mode')
    expect(autoAllowed({ mode: 'auto-edit', always: [] }, 'Bash', { command: 'ls' })).toBeNull()
    expect(autoAllowed({ mode: 'full', always: [] }, 'Bash', { command: 'rm -rf /' })).toBe('mode')
  })
  test('rules as Claude Code writes them', () => {
    expect(alwaysRuleFor('Bash', { command: 'git status --short' })).toBe('Bash(git status:*)')
    expect(alwaysRuleFor('Bash', { command: 'ls -la' })).toBe('Bash(ls:*)')
    expect(alwaysRuleFor('Bash', { command: 'ls; rm x' })).toBeNull()
    expect(alwaysRuleFor('Edit', { file_path: 'a' })).toBe('Edit')
    expect(ruleCovers('Bash(git status:*)', 'Bash', { command: 'git status' })).toBe(true)
    expect(ruleCovers('Bash(git status:*)', 'Bash', { command: 'git statusx' })).toBe(false)
    expect(ruleCovers('Bash(git status:*)', 'Bash', { command: 'git status $(rm x)' })).toBe(false)
    expect(ruleCovers('Edit', 'Edit', {})).toBe(true)
    expect(ruleCovers('Edit', 'Write', {})).toBe(false)
  })
})

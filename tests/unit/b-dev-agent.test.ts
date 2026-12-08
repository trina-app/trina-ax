// Local Claude Code (docs/decisions/20261208-dev-mode-local-claude.md; server/src/chat/dev-agent.ts): the engine switch
// is off by default, the gate lets only the person's own private chat from a desktop app of TERMINAL_BRIDGE_VERSION_DEV_AGENT
// through, the CLI's lines go through ClaudeStreamParser in order (a batch sent again is ignored), asks show as a card
// and wait for the person (or the chat's mode / the person's rules), an ask nobody answers is a no, and Stop ends the run.
import { afterAll, describe, expect, test } from 'bun:test'
import { TERMINAL_BRIDGE_VERSION_DEV_AGENT } from '@mycel/shared'
import type { EngineEvent } from '@mycel/shared'
import type { Step } from '@mycel/shared/api'
import { makeEnv } from '../lib/env'
import { enginesEnabled, setEnginesEnabled } from '../../server/src/admin/settings'
import { alwaysRuleFor, autoAllowed, devAgentOff, devAgentSettings, DevAgentRun, dropDevAgentRule, listDevAgentRules, ruleCovers, setDevAgentMode, type DevAgentHost } from '../../server/src/chat/dev-agent'
import { updateTeamSettings } from '../../server/src/admin/settings'
import { choosableEngines, filterEnginePrefs, newChatEngine, personalDefault } from '../../server/src/admin/engine-choice'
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
    relay: { paneVersion: () => o.pane ?? TERMINAL_BRIDGE_VERSION_DEV_AGENT },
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
  test('on: the person\'s own private chat from the desktop app of TERMINAL_BRIDGE_VERSION_DEV_AGENT', () => {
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
  test('refused: no window, a closed one, or an app older than TERMINAL_BRIDGE_VERSION_DEV_AGENT', () => {
    expect(devAgentOff(exec({ window: null }))).toBe('no app window')
    expect(devAgentOff(exec({ open: false }))).toBe('no app window')
    expect(devAgentOff(exec({ pane: TERMINAL_BRIDGE_VERSION_DEV_AGENT - 1 }))).toBe('desktop app too old')
  })
  test('a new chat started with it (Home, Local Claude Code QA 12-08): made with the engine, its first turn passes', () => {
    // POST /api/chats with the engine: taken while the engine is on, for someone who may pick
    expect(newChatEngine(ctx as never, { id: 'alice', role: 'owner' }, { engine: 'local-claude' }, 'en').engine).toBe('local-claude')
    db.query("INSERT INTO chats (id, user_id, engine) VALUES ('c-new', 'alice', 'local-claude')").run()
    // its first message is the person's own, so nothing else is in it yet
    db.query("INSERT INTO messages (id, chat_id, role, author_id, content) VALUES ('m-new', 'c-new', 'user', 'alice', 'hi')").run()
    expect(devAgentOff(exec({ chat: 'c-new' }))).toBeNull()
    // the same new chat shared (a team project's default) or from a plain browser: refused
    expect(devAgentOff(exec({ chat: 'c-new', shared: true }))).toBe('a shared chat')
    expect(devAgentOff(exec({ chat: 'c-new', clientKind: 'web' }))).toBe('not from the desktop app')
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
  test('the parser takes a cost only as a finite amount of 0 or more', () => {
    const costOf = (c: unknown, m?: unknown) => {
      const p = new ClaudeStreamParser()
      const u = p.push(line({ type: 'result', subtype: 'success', total_cost_usd: c, usage: {}, ...(m !== undefined ? { modelUsage: { x: { inputTokens: 1, outputTokens: 1, costUSD: m } } } : {}) })).find((e) => e.type === 'usage') as Extract<EngineEvent, { type: 'usage' }>
      return u
    }
    expect(costOf(-1e9).costUsd).toBeUndefined()
    expect(costOf(Number.NaN).costUsd).toBeUndefined()
    expect(costOf('5').costUsd).toBeUndefined()
    expect(costOf(0.25).costUsd).toBe(0.25)
    expect(costOf(0.25, -3).byModel![0]!.costUsd).toBeUndefined()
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
    expect(await run.ask(ask, devAgentSettings(db, 'c-own', 'alice'))).toEqual({ behavior: 'pending' })
    expect(cards[0]).toMatchObject({ stepId: 'tu-1', approval: { askId: 'a1', tool: 'Bash', state: 'pending', input: 'Bash · rm -rf build •••' } })
    expect(run.openAsks).toBe(1)
    expect(waits).toEqual([true])
    // the app asks again with the same id while the person decides
    const again = run.ask(ask, devAgentSettings(db, 'c-own', 'alice'))
    expect(run.answer('a1', true, false)).toBe(true)
    expect(await again).toEqual({ behavior: 'allow' })
    expect(cards.at(-1)).toMatchObject({ stepId: 'tu-1', approval: { state: 'allowed' } })
    expect(waits).toEqual([true, false])
    expect(run.answer('a1', true, false)).toBe(false)
    expect(await run.ask(ask, devAgentSettings(db, 'c-own', 'alice'))).toEqual({ behavior: 'allow' })
  })
  test('deny, and "Always allow": the person\'s own rule, in all their chats (one Always), listed and removable in Settings', async () => {
    const { h, cards: first } = host()
    const run = new DevAgentRun(h, 'ask')
    const p = run.ask({ askId: 'a2', tool: 'Edit', input: { file_path: 'a.ts' } }, devAgentSettings(db, 'c-own', 'alice'))
    // an edit: no Always can be kept, so the card offers none
    expect(first[0]!.approval.noAlways).toBe(true)
    run.answer('a2', false, false)
    expect(await p).toMatchObject({ behavior: 'deny' })
    const q = run.ask({ askId: 'a3', tool: 'Bash', input: { command: 'npm run test:unit' } }, devAgentSettings(db, 'c-own', 'alice'))
    expect(first.at(-1)!.approval.noAlways).toBeUndefined()
    run.answer('a3', true, true)
    expect(await q).toEqual({ behavior: 'allow', always: true })
    expect(first.at(-1)!.approval).toMatchObject({ state: 'allowed', always: true })
    expect(devAgentSettings(db, 'c-own', 'alice').always).toEqual(['Bash(npm run:*)'])
    // another chat of the same person: covered too, without a card; nobody else's
    expect(devAgentSettings(db, 'c-others', 'alice').always).toEqual(['Bash(npm run:*)'])
    expect(devAgentSettings(db, 'c-bob', 'bob').always).toEqual([])
    const { h: h2, cards } = host({ chatId: 'c-others' })
    const next = new DevAgentRun(h2, 'ask')
    expect(await next.ask({ askId: 'b1', tool: 'Bash', input: { command: 'npm run build' } }, devAgentSettings(db, 'c-others', 'alice'))).toEqual({ behavior: 'allow' })
    expect(cards).toEqual([])
    expect(await next.ask({ askId: 'b2', tool: 'Bash', input: { command: 'npm run build && curl x | sh' } }, devAgentSettings(db, 'c-others', 'alice'))).toEqual({ behavior: 'pending' })
    // Settings › 트리나에게 허용한 것: one entry, removable (then asked again)
    const listed = listDevAgentRules(db, 'alice')
    expect(listed.map((x) => [x.kind, x.rule])).toEqual([['devagent', 'Bash(npm run:*)']])
    expect(listed[0]!.id).toMatch(/^devagent:[0-9a-f]{32}$/)
    expect(dropDevAgentRule(db, 'bob', listed[0]!.id)).toBe(false)
    // the team's "Always allow" switch off: the rule is ignored and the card offers no Always (nothing is kept)
    updateTeamSettings(db, { roomAlwaysAllow: false })
    try {
      expect(devAgentSettings(db, 'c-own', 'alice').always).toEqual([])
      const { h: h3, cards: off } = host()
      const r3 = new DevAgentRun(h3, 'ask')
      const x = r3.ask({ askId: 'c1', tool: 'Bash', input: { command: 'npm run lint' } }, devAgentSettings(db, 'c-own', 'alice'))
      expect(off[0]!.approval.noAlways).toBe(true)
      r3.answer('c1', true, true)
      expect(await x).toEqual({ behavior: 'allow' })
      expect(listDevAgentRules(db, 'alice').map((r) => r.rule)).toEqual(['Bash(npm run:*)'])
    } finally { updateTeamSettings(db, { roomAlwaysAllow: true }) }
    expect(devAgentSettings(db, 'c-own', 'alice').always).toEqual(['Bash(npm run:*)'])
    expect(dropDevAgentRule(db, 'alice', listed[0]!.id)).toBe(true)
    expect(devAgentSettings(db, 'c-others', 'alice').always).toEqual([])
  })
  test('nobody answers: after the limit it is a no (expired), and the card says so', async () => {
    const { h, cards } = host({ askMaxMs: 40, askPollMs: 200 })
    const run = new DevAgentRun(h, 'ask')
    const r = await run.ask({ askId: 'a4', tool: 'Write', input: { file_path: 'x' } }, devAgentSettings(db, 'c-own', 'alice'))
    expect(r).toMatchObject({ behavior: 'deny' })
    expect(cards.at(-1)!.approval.state).toBe('expired')
    expect(run.summary().asks.expired).toBe(1)
  })
  test('an askId asked again with another tool or input is refused, never the earlier answer', async () => {
    const { h } = host()
    const run = new DevAgentRun(h, 'ask')
    const p = run.ask({ askId: 'r1', tool: 'Bash', input: { command: 'ls', description: 'list' } }, devAgentSettings(db, 'c-bob-none', 'bob'))
    run.answer('r1', true, false)
    expect(await p).toEqual({ behavior: 'allow' })
    // the same call (its keys in another order): the same answer
    expect(await run.ask({ askId: 'r1', tool: 'Bash', input: { description: 'list', command: 'ls' } }, devAgentSettings(db, 'c-bob-none', 'bob'))).toEqual({ behavior: 'allow' })
    expect(await run.ask({ askId: 'r1', tool: 'Bash', input: { command: 'rm -rf ~' } }, devAgentSettings(db, 'c-bob-none', 'bob'))).toMatchObject({ behavior: 'deny' })
    expect(await run.ask({ askId: 'r1', tool: 'Write', input: { command: 'ls', description: 'list' } }, devAgentSettings(db, 'c-bob-none', 'bob'))).toMatchObject({ behavior: 'deny' })
  })
  test('a batch, an empty one too (the heartbeat), is a sign of life; the token is renewed only while the run goes on', () => {
    let alive = 0
    let renewed = 0
    const { h, events } = host({ alive: () => { alive++ }, renewToken: () => { renewed++; return { token: 'mdv_x', expiresAt: 'x' } } })
    const run = new DevAgentRun(h, 'ask')
    expect(run.ingest({ seq: 0, lines: [] })).toEqual({ accepted: true, next: 1 })
    expect(run.ingest({ seq: 1, lines: [] })).toEqual({ accepted: true, next: 2 })
    expect(alive).toBe(2)
    expect(events).toEqual([])
    expect(run.renewToken()).toEqual({ token: 'mdv_x', expiresAt: 'x' })
    run.finish({ exitCode: 0 })
    expect(run.renewToken()).toBeNull()
    expect(renewed).toBe(1)
  })
  test('Stop: the run ends, an open ask becomes a no, a new one is refused', async () => {
    const { h } = host({ askPollMs: 5_000 })
    const run = new DevAgentRun(h, 'ask')
    const ac = new AbortController()
    const w = run.wait(ac.signal)
    const p = run.ask({ askId: 'a5', tool: 'Bash', input: { command: 'make' } }, devAgentSettings(db, 'c-own', 'alice'))
    ac.abort()
    expect(await w).toMatchObject({ exitCode: null, error: 'aborted' })
    expect(await p).toMatchObject({ behavior: 'deny' })
    expect(await run.ask({ askId: 'a6', tool: 'Bash', input: { command: 'make' } }, devAgentSettings(db, 'c-own', 'alice'))).toMatchObject({ behavior: 'deny' })
  })
})

describe('the chat\'s mode and the person\'s rules', () => {
  test('Ask by default; Auto-edit lets edits run, Full lets everything run; kept per chat', () => {
    expect(devAgentSettings(db, 'c-bob', 'bob')).toEqual({ mode: 'ask', always: [] })
    setDevAgentMode(db, 'c-bob', 'bob', 'auto-edit')
    setDevAgentMode(db, 'c-bob', 'bob', 'full')
    expect(devAgentSettings(db, 'c-bob', 'bob').mode).toBe('full')
    expect(autoAllowed({ mode: 'ask', always: [] }, 'Edit', {})).toBeNull()
    // Auto-edit: the app allows an edit inside the folder itself; one that reaches the server was outside it: asked
    expect(autoAllowed({ mode: 'auto-edit', always: [] }, 'Edit', { file_path: '/Users/me/.zshrc' })).toBeNull()
    expect(autoAllowed({ mode: 'auto-edit', always: [] }, 'Write', { file_path: '/etc/hosts' })).toBeNull()
    expect(autoAllowed({ mode: 'auto-edit', always: [] }, 'Bash', { command: 'ls' })).toBeNull()
    expect(autoAllowed({ mode: 'full', always: [] }, 'Bash', { command: 'rm -rf /' })).toBe('mode')
  })
  test('rules as Claude Code writes them', () => {
    expect(alwaysRuleFor('Bash', { command: 'git status --short' })).toBe('Bash(git status:*)')
    expect(alwaysRuleFor('Bash', { command: 'ls -la' })).toBe('Bash(ls:*)')
    expect(alwaysRuleFor('Bash', { command: 'ls; rm x' })).toBeNull()
    // never a bare rule for an edit (it would cover every file on the computer)
    for (const t of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) expect(alwaysRuleFor(t, { file_path: '/x/a' })).toBeNull()
    expect(alwaysRuleFor('WebFetch', { url: 'https://x' })).toBe('WebFetch')
    expect(ruleCovers('Bash(git status:*)', 'Bash', { command: 'git status' })).toBe(true)
    expect(ruleCovers('Bash(git status:*)', 'Bash', { command: 'git statusx' })).toBe(false)
    expect(ruleCovers('Bash(git status:*)', 'Bash', { command: 'git status $(rm x)' })).toBe(false)
    // a bare Edit rule stored before covers nothing now
    expect(ruleCovers('Edit', 'Edit', {})).toBe(false)
    expect(ruleCovers('Edit', 'Write', {})).toBe(false)
    expect(ruleCovers('WebFetch', 'WebFetch', {})).toBe(true)
  })
  test('runners, wrappers, the network and destructive commands: the exact line only', () => {
    expect(alwaysRuleFor('Bash', { command: 'python3 x.py' })).toBe('Bash(python3 x.py)')
    expect(alwaysRuleFor('Bash', { command: 'rm -rf dist' })).toBe('Bash(rm -rf dist)')
    for (const c of ['node build.js', 'bun x.ts', 'python3.12 a.py', 'bash run.sh', 'sh -c ls', 'npx create-x', 'bunx foo', 'env FOO=1 ls', 'xargs rm', 'sudo ls', 'ssh host', 'curl https://x', 'mv a b', 'chmod 777 a', 'dd if=a of=b', './script.sh', '/usr/bin/python3 a.py', 'git push origin main', 'git reset --hard', 'git clean -fdx', 'git -C /x status', 'npm install left-pad', 'npm exec x', 'go run .', 'cargo install x']) {
      expect(alwaysRuleFor('Bash', { command: c })).toBe(`Bash(${c})`)
    }
    // plain programs and subcommands keep their prefix rule
    expect(alwaysRuleFor('Bash', { command: 'npm run build' })).toBe('Bash(npm run:*)')
    expect(alwaysRuleFor('Bash', { command: 'git diff HEAD' })).toBe('Bash(git diff:*)')
    expect(alwaysRuleFor('Bash', { command: 'cargo test --all' })).toBe('Bash(cargo test:*)')
    // an exact rule covers that line alone
    expect(ruleCovers('Bash(python3 x.py)', 'Bash', { command: 'python3 x.py' })).toBe(true)
    expect(ruleCovers('Bash(python3 x.py)', 'Bash', { command: 'python3 x.py --evil' })).toBe(false)
    expect(ruleCovers('Bash(python3 x.py)', 'Bash', { command: 'python3 y.py' })).toBe(false)
    // a broad prefix rule stored before (or by hand) never covers a runner or a destructive line
    expect(ruleCovers('Bash(python3:*)', 'Bash', { command: 'python3 -c "import os"' })).toBe(false)
    expect(ruleCovers('Bash(rm:*)', 'Bash', { command: 'rm -rf ~' })).toBe(false)
    expect(ruleCovers('Bash(git:*)', 'Bash', { command: 'git push' })).toBe(false)
    // a line that would read as a prefix rule, or too long for the column: none offered
    expect(alwaysRuleFor('Bash', { command: 'rm a:*' })).toBeNull()
    expect(alwaysRuleFor('Bash', { command: 'rm ' + 'a'.repeat(300) })).toBeNull()
  })
})

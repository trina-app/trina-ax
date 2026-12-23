// The team MCP's browser tools take a `task`, as the local MCP's (docs/decisions/20261223-remote-mcp-browser-tasks.md):
// agents working at once over one MCP session each pass their own, and each task is a run of its own (own run id,
// window, tab group, turn, queue, idle end). Isolation between people, connections and sessions is in
// tests/security/remote-mcp-browser-tasks.test.ts.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { BrowserCall } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { BROWSER_GUIDE, LIST_PROFILES, CONNECT_PROFILE, MCP_RUN_IDLE, runIdOf, TASK_LIMITS, TASK_MAX_CHARS, TASK_TEXT, taskOf } from '../../server/src/connectors/remote-mcp/browser'
import { HISTORY_TOOL } from '../../server/src/chrome/history'
import { scopeKey } from '../../server/src/connectors/remote-mcp/scope'
import { taskOf as localTaskOf, TASKS_MAX, TASK_NAMES_MAX, TASK_MAX_CHARS as LOCAL_TASK_MAX_CHARS } from '../../chrome-extension/local/src/mcp'
import { TASK_TEXT as LOCAL_TASK_TEXT } from '../../chrome-extension/local/src/skill-text'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'

setDefaultTimeout(30_000)
const ORIGIN = 'https://team.example'

let h: Harness
let oauth: RemoteOAuth
beforeAll(async () => {
  h = await startHarness({ name: 'remote-mcp-browser-tasks', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } })
  oauth = remoteOAuthOf(h.ctx, { origin: ORIGIN })
})
afterAll(async () => { await h.close() })

const { ext, link, serve, connect } = mcpBrowserKit(() => h, () => oauth)
const tools = () => remoteToolsOf(h.ctx)
const call = (token: string, name: string, args: unknown = {}, session: string | null = 'sess-a') => tools().browser(token, name, args, undefined, session)
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
const wipe = (user: string) => { h.ctx.db.query('DELETE FROM chrome_links WHERE user_id = ?').run(user); h.ctx.db.query('DELETE FROM remote_mcp_browser_pauses').run(); h.ctx.db.query('DELETE FROM remote_mcp_limits').run() }
const runOf = (c: BrowserCall) => c.run!.id
const RANDOM_RUN = /^mcp:[0-9a-f]{20}$/

describe('task on the team MCP\'s browser tools', () => {
  test('every browser tool takes task (not the profile tools or history); the descriptions tell parallel agents to pass it', () => {
    const c = connect('alice', true)
    const listed = tools().list(oauth.authenticate(c.token)) as { name: string; inputSchema: { properties?: Record<string, { description?: string; maxLength?: number }> } }[]
    const browser = listed.filter((t) => ![LIST_PROFILES, CONNECT_PROFILE, HISTORY_TOOL].includes(t.name) && t.inputSchema.properties?.profile)
    expect(browser.length).toBeGreaterThan(10)
    for (const t of browser) expect({ t: t.name, task: t.inputSchema.properties?.task?.maxLength }).toEqual({ t: t.name, task: TASK_MAX_CHARS })
    for (const n of [LIST_PROFILES, CONNECT_PROFILE, HISTORY_TOOL]) expect(listed.find((t) => t.name === n)!.inputSchema.properties?.task).toBeUndefined()
    expect(TASK_TEXT).toContain('several agents work in the browser at once')
    expect(BROWSER_GUIDE).toContain('each passes its own `task` on every browser call')
  })

  test('the same rule as the local MCP: limits, words, and the name cleaning', () => {
    expect(TASK_LIMITS).toEqual({ live: TASKS_MAX, names: TASK_NAMES_MAX })
    expect(TASK_MAX_CHARS).toBe(LOCAL_TASK_MAX_CHARS)
    expect(TASK_TEXT).toBe(LOCAL_TASK_TEXT)
    const inputs: unknown[] = [undefined, null, '', '   ', 'flights', '  Flights  ', 'a\u200bb', 'x\u202ey\u2066z', 'one\ntwo\u2028three', '\u0007bell', 'a'.repeat(80), '항공권 검색', '👍'.repeat(50), 7, {}, ['x']]
    for (const v of inputs) expect({ v, r: taskOf(v) }).toEqual({ v, r: localTaskOf(v) })
    expect(taskOf('x\u202ey\u200bz\u2066')).toEqual({ task: 'xyz' })
    expect(taskOf('a'.repeat(80))).toEqual({ task: 'a'.repeat(TASK_MAX_CHARS) })
    expect('error' in taskOf(3)).toBe(true)
  })

  test('each task of one session is its own run (random id, own turn, own title); no task is the session\'s run; the name never reaches the tool', async () => {
    wipe('alice')
    const w = await link('alice', 'Tasks')
    const e = await ext(w.token)
    const stop = serve(e)
    try {
      const c = connect('alice', true)
      expect((await call(c.token, 'navigate', { url: 'https://example.com/', task: 'flights' })).isError).toBeFalsy()
      expect((await call(c.token, 'navigate', { url: 'https://example.org/', task: 'hotels' })).isError).toBeFalsy()
      expect((await call(c.token, 'tabs_context', {})).isError).toBeFalsy()
      // the same task again, written another way (case, zero-width, bidi): the same run
      expect((await call(c.token, 'read_page', { task: 'FLIGHTS\u200b\u202e' })).isError).toBeFalsy()
      const [f, ho, main, f2] = e.calls()
      expect(runOf(f!)).toMatch(RANDOM_RUN)
      expect(runOf(ho!)).toMatch(RANDOM_RUN)
      expect(new Set([runOf(f!), runOf(ho!), runOf(main!)]).size).toBe(3)
      expect(runOf(main!)).toBe(runIdOf(c.grantId, scopeKey('sess-a')))
      expect(runOf(f2!)).toBe(runOf(f!))
      expect(new Set([f!.turnId, ho!.turnId, main!.turnId]).size).toBe(3)
      expect(f2!.turnId).toBe(f!.turnId)
      expect(f!.run!.title).toBe('Claude Code · flights')
      expect(ho!.run!.title).toBe('Claude Code · hotels')
      for (const x of e.calls()) expect(x.args.task).toBeUndefined()
      // nor inside a batch's steps
      expect((await call(c.token, 'browser_batch', { task: 'flights', actions: [{ name: 'read_page', input: { task: 'hotels' } }] })).isError).toBeFalsy()
      const batch = e.calls().at(-1)!
      expect(runOf(batch)).toBe(runOf(f!))
      expect(JSON.stringify(batch.args)).not.toContain('hotels')
      expect(textOf(await call(c.token, 'read_page', { task: 5 }))).toContain('`task` must be a short text')
    } finally { stop(); e.ws.close() }
  })

  test('parallel tasks of one session do not wait for each other; calls of one task still go one at a time', async () => {
    wipe('alice')
    const w = await link('alice', 'Parallel')
    const e = await ext(w.token)
    let held = true
    const answered = new Set<string>()
    const timer = setInterval(() => {
      for (const x of e.calls()) {
        if (answered.has(x.callId) || (held && x.tool === 'find')) continue
        answered.add(x.callId)
        e.send({ type: 'browser.ack', callId: x.callId })
        e.send({ type: 'browser.result', result: { callId: x.callId, ok: true, content: [{ type: 'text', text: 'page text' }] } })
      }
    }, 15)
    try {
      const c = connect('alice', true)
      const slow = call(c.token, 'find', { query: 'x', task: 'a' })
      for (let i = 0; i < 100 && !e.calls().some((x) => x.tool === 'find'); i++) await Bun.sleep(10)
      // task b answers while a's call is still running
      expect((await call(c.token, 'tabs_context', { task: 'b' })).isError).toBeFalsy()
      // a's next call waits behind a's running one
      let second = false
      const next = call(c.token, 'tabs_context', { task: 'a' }).then((r) => { second = true; return r })
      await Bun.sleep(150)
      expect(second).toBe(false)
      held = false
      expect((await slow).isError).toBeFalsy()
      expect((await next).isError).toBeFalsy()
    } finally { clearInterval(timer); e.ws.close() }
  })

  test('caps: at most TASK_LIMITS.live live tasks per session; a task that comes back keeps its run id; past TASK_LIMITS.names the one used longest ago is forgotten', async () => {
    wipe('alice')
    const w = await link('alice', 'Caps')
    const e = await ext(w.token)
    const stop = serve(e)
    const limits = { ...TASK_LIMITS }, idle = { ...MCP_RUN_IDLE }
    TASK_LIMITS.live = 2; TASK_LIMITS.names = 3
    MCP_RUN_IDLE.ms = 60_000; MCP_RUN_IDLE.closeMs = 120_000
    try {
      const c = connect('alice', true)
      const idOf = async (task: string, session = 'caps') => { const r = await call(c.token, 'tabs_context', { task }, session); expect(r.isError).toBeFalsy(); return runOf(e.calls().at(-1)!) }
      const a = await idOf('a'), b = await idOf('b')
      const full = await call(c.token, 'tabs_context', { task: 'c' }, 'caps')
      expect(textOf(full)).toContain('already has 2 tasks working in the browser at once')
      // the session's own run and another session are not held back by it
      expect((await call(c.token, 'tabs_context', {}, 'caps')).isError).toBeFalsy()
      expect((await call(c.token, 'tabs_context', { task: 'c' }, 'caps-other')).isError).toBeFalsy()
      // the session ends (DELETE): its tasks' windows close; the names stay, with their run ids
      const ends = () => e.frames.filter((f) => f.type === 'run.end' && (f as { close: boolean }).close).map((f) => (f as { runId: string }).runId)
      const res = await fetch(`${h.url}/mcp`, { method: 'DELETE', headers: { authorization: `Bearer ${c.token}`, 'mcp-session-id': 'caps' } })
      expect(res.status).toBe(204)
      for (let i = 0; i < 40 && ends().length < 3; i++) await Bun.sleep(25)
      expect(new Set(ends())).toEqual(new Set([a, b, runIdOf(c.grantId, scopeKey('caps'))]))
      // the other session's task is untouched
      expect(ends()).not.toContain(runOf(e.calls().find((x) => x.run!.title.endsWith('· c'))!))
      expect(await idOf('a')).toBe(a)
      // names a, b, c (b used longest ago): a fourth forgets b, never a live one
      const cc = await idOf('c')
      expect(cc).not.toBe(a)
      await fetch(`${h.url}/mcp`, { method: 'DELETE', headers: { authorization: `Bearer ${c.token}`, 'mcp-session-id': 'caps' } })
      for (let i = 0; i < 40 && !ends().includes(cc); i++) await Bun.sleep(25)
      const d = await idOf('d')
      expect(await idOf('a')).toBe(a)
      await fetch(`${h.url}/mcp`, { method: 'DELETE', headers: { authorization: `Bearer ${c.token}`, 'mcp-session-id': 'caps' } })
      for (let i = 0; i < 40 && !ends().includes(d); i++) await Bun.sleep(25)
      const b2 = await idOf('b')
      expect(b2).toMatch(RANDOM_RUN)
      expect(b2).not.toBe(b)
    } finally { Object.assign(TASK_LIMITS, limits); Object.assign(MCP_RUN_IDLE, idle); stop(); e.ws.close() }
  })

  test('a task\'s idle end waits while one of its calls runs, then counts from its last call', async () => {
    wipe('alice')
    const w = await link('alice', 'Idle')
    const e = await ext(w.token)
    let held = true
    const answered = new Set<string>()
    const timer = setInterval(() => {
      for (const x of e.calls()) {
        if (answered.has(x.callId) || (held && x.tool === 'find')) continue
        answered.add(x.callId)
        e.send({ type: 'browser.ack', callId: x.callId })
        e.send({ type: 'browser.result', result: { callId: x.callId, ok: true, content: [{ type: 'text', text: 'page text' }] } })
      }
    }, 15)
    const idle = { ...MCP_RUN_IDLE }
    MCP_RUN_IDLE.ms = 80; MCP_RUN_IDLE.closeMs = 160
    try {
      const c = connect('alice', true)
      expect((await call(c.token, 'tabs_context', { task: 'long' })).isError).toBeFalsy()
      const runId = runOf(e.calls()[0]!)
      const slow = call(c.token, 'find', { query: 'x', task: 'long' })
      await Bun.sleep(400)
      expect(e.frames.some((f) => f.type === 'run.end' && (f as { runId: string }).runId === runId)).toBe(false)
      held = false
      expect((await slow).isError).toBeFalsy()
      const ends = () => e.frames.filter((f) => f.type === 'run.end' && (f as { runId: string }).runId === runId)
      for (let i = 0; i < 80 && ends().length < 2; i++) await Bun.sleep(25)
      expect(ends()).toEqual([{ type: 'run.end', runId, close: false }, { type: 'run.end', runId, close: true }])
    } finally { Object.assign(MCP_RUN_IDLE, idle); clearInterval(timer); e.ws.close() }
  })
})

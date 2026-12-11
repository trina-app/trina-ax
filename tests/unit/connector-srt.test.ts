// Programs on the team server as connectors (server/src/integrations/connections/stdio-srt.ts; docs/decisions/
// 20261206-paste-connect.md; the plan docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md PR-3): the registry
// (start, idle stop, crash and restart, needs-a-look after three crashes, the count cap, no stop while a call is in
// flight, a stuck program's queue stays bounded and the connection's buffer is respected), and the connection on the
// server: team access, the member's view, and the three engines (API, Claude Code, Codex) seeing its tools.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { LocalAppSpec, localCommandLines, runsOnOf, secretArgNames, type Integration } from '@mycel/shared/api'
import { ConnectorServerError } from '../../server/src/devenv/srt/stdio'
import { CRASH_LIMIT, IDLE_MS, MAX_IN_FLIGHT, MAX_WAITING, ProgramError, Programs, type ProgramStart } from '../../server/src/integrations/connections/stdio-srt'
import { integrationsOf, keyProblem, type Integrations } from '../../server/src/integrations/connections/service'
import { integrationToolProvider } from '../../server/src/integrations/connections/tools'
import { getRow, mayUse, offByTeam, usable, view } from '../../server/src/integrations/connections/store'
import { onComputer, onServer } from '../../server/src/integrations/connections/local'
import { setSetting } from '../../server/src/admin/settings'
import { runManaging } from '../../server/src/auth/manage-context'
import { apiToolsOf } from '../../server/src/engine/api-agent'
import { buildClaudeLaunch } from '../../server/src/engine/claude'
import { codexArgs } from '../../server/src/engine/codex'
import { TEAM_TOOL_PREFIX } from '@mycel/shared'
import { makeCApp, type CApp, type Person } from '../lib/c-app'
import { BRIDGE, fakeRun, type FakeRun } from '../lib/connector-fakes'

setDefaultTimeout(30_000)

const spec = (id: string): ProgramStart => ({ key: 'k1', name: `P-${id}`, spec: { integrationId: id, command: 'npx', args: ['-y', 'x'], env: {} }, hide: (s) => s })
const init = { jsonrpc: '2.0', id: 'c1', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }
const list = (id: unknown = 'l1') => ({ jsonrpc: '2.0', id, method: 'tools/list' })
const call = (id: unknown, text = 'hi') => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'echo', arguments: { text } } })
const soon = () => ({ deadline: Date.now() + 5_000 })

function registry(o: { cap?: number; now?: () => number; stuck?: boolean; delayMs?: number; stopMs?: number } = {}) {
  const runs: FakeRun[] = []
  const looks: string[] = []
  let allowed = true
  const p = new Programs({
    start: async () => { const r = fakeRun({ stuck: o.stuck, stderr: 'boom: it fell over', delayMs: o.delayMs, stopMs: o.stopMs }); runs.push(r); return r },
    cap: () => o.cap ?? 6, now: o.now, sweepMs: 3_600_000,
    onNeedsLook: (id) => looks.push(id), allowed: () => allowed,
  })
  return { p, runs, looks, setAllowed: (v: boolean) => { allowed = v } }
}

describe('the shared shape: runsOn and secret arguments', () => {
  test('a server program\'s command shows each secret as ••••; old rows are computer programs', () => {
    const s = LocalAppSpec.parse({ adapter: 'mcp', command: 'npx', args: ['-y', 'srv', '--api-key', { secret: 'API_KEY' }, { secret: 'TOKEN', prefix: '--token=' }], env: ['OTHER'], runsOn: 'server' })
    expect(localCommandLines(s)).toEqual(['npx -y srv --api-key •••• --token=••••'])
    expect(secretArgNames(s)).toEqual(['API_KEY', 'TOKEN'])
    expect(runsOnOf(s)).toBe('server')
    expect(runsOnOf({ adapter: 'mcp', command: 'aside', args: ['mcp'], env: [] })).toBe('computer')
    expect(onServer({ local_app: JSON.stringify(s) })).toBe(true)
    expect(onComputer({ local_app: JSON.stringify(s) })).toBe(false)
    expect(onComputer({ local_app: JSON.stringify({ adapter: 'mcp', command: 'aside', args: ['mcp'], env: [] }) })).toBe(true)
    // a spec that does not parse is no server program (used by nobody as a team row)
    expect(onServer({ local_app: '{"runsOn":"server"}' })).toBe(false)
    expect(LocalAppSpec.safeParse({ ...s, runsOn: 'elsewhere' }).success).toBe(false)
    expect(LocalAppSpec.safeParse({ ...s, args: [{ secret: 'bad name' }] }).success).toBe(false)
  })
})

describe('the bridge: secret arguments', () => {
  test('a value goes only where the argv holds the placeholder, each one filled; anything else is refused', async () => {
    const { fillArgs, SECRET_ARG } = await import(BRIDGE) as { fillArgs(a: string[], g: unknown): string[]; SECRET_ARG: string }
    expect(SECRET_ARG).toBe('@trina-secret-arg')
    expect(fillArgs(['-y', 'x', '--token', SECRET_ARG], { 3: 'v' })).toEqual(['-y', 'x', '--token', 'v'])
    expect(fillArgs(['a'], undefined)).toEqual(['a'])
    expect(() => fillArgs(['a', SECRET_ARG], undefined)).toThrow('no value')
    expect(() => fillArgs(['a', 'b'], { 1: 'v' })).toThrow('no secret argument')
    expect(() => fillArgs(['a', SECRET_ARG], { 5: 'v' })).toThrow('no secret argument')
    expect(() => fillArgs(['a', SECRET_ARG], { 1: 'a\0b' })).toThrow('bad value')
    expect(() => fillArgs(['a', SECRET_ARG], [])).toThrow('not an object')
  })
})

describe('the registry', () => {
  test('the first call starts the program; initialize, tools/list and a call go through under their own ids', async () => {
    const { p, runs } = registry()
    const a = await p.request('c1', () => spec('c1'), init, soon())
    expect(a).toMatchObject({ id: 'c1', result: { serverInfo: { name: 'fake' } } })
    await p.request('c1', () => spec('c1'), { jsonrpc: '2.0', method: 'notifications/initialized' }, soon())
    const l = await p.request('c1', () => spec('c1'), list('L'), soon())
    expect(l).toMatchObject({ id: 'L', result: { tools: [{ name: 'echo' }, { name: 'key' }] } })
    // two callers with the same id at once: each gets its own answer (the registry's own ids on the wire)
    const [x, y] = await Promise.all([p.request('c1', () => spec('c1'), call(7, 'one'), soon()), p.request('c1', () => spec('c1'), call(7, 'two'), soon())])
    expect([x!.id, y!.id]).toEqual([7, 7])
    expect([(x as any).result.content[0].text, (y as any).result.content[0].text].sort()).toEqual(['echo: one', 'echo: two'])
    expect(runs.length).toBe(1)
    const ids = runs[0]!.written.map((w) => JSON.parse(w).id).filter((i) => i !== undefined)
    expect(new Set(ids).size).toBe(ids.length)
    // a second client's initialize is answered from the run's own answer: the program gets one
    const again = await p.request('c1', () => spec('c1'), { ...init, id: 'second' }, soon())
    expect(again).toMatchObject({ id: 'second', result: { serverInfo: { name: 'fake' } } })
    expect(runs[0]!.written.filter((w) => JSON.parse(w).method === 'initialize').length).toBe(1)
    await p.close()
  })

  test('idle: stopped after 15 minutes with no call, never while a call is in flight; the next call starts it again with initialize', async () => {
    let now = Date.now()
    const { p, runs } = registry({ now: () => now })
    await p.request('i1', () => spec('i1'), init, { deadline: now + 5000 })
    await p.request('i1', () => spec('i1'), { jsonrpc: '2.0', method: 'notifications/initialized' }, { deadline: now + 5000 })
    // a call in flight (the program answers late): the sweep leaves it
    runs[0]!.stuck = true
    const slow = p.request('i1', () => spec('i1'), call(1), { deadline: Date.now() + 60_000 })
    await Bun.sleep(10)
    now += IDLE_MS + 1
    expect(await p.sweep()).toEqual([])
    expect(p.state('i1')).toMatchObject({ running: true, inFlight: 1 })
    // the program never answers that call: stopped by hand, the call fails
    await p.stop('i1', 'test')
    await expect(slow).rejects.toThrow()
    // next call: a new process, initialize sent again before the call (the program refuses a call before it)
    const r = await p.request('i1', () => spec('i1'), call(2, 'back'), { deadline: Date.now() + 5000 })
    expect((r as any).result.content[0].text).toBe('echo: back')
    expect(runs.length).toBe(2)
    expect(runs[1]!.written.map((w) => JSON.parse(w).method)).toEqual(['initialize', 'notifications/initialized', 'tools/call'])
    now += IDLE_MS + 1
    expect(await p.sweep()).toEqual(['i1'])
    expect(runs[1]!.stopped).toBe('idle')
    await p.close()
  })

  test('a crash: the calls in flight fail, the next call starts it again; three crashes in ten minutes need a look until checked again', async () => {
    const { p, runs, looks } = registry()
    await p.request('k1', () => spec('k1'), init, soon())
    for (let i = 0; i < CRASH_LIMIT; i++) {
      if (i > 0) await p.request('k1', () => spec('k1'), list(), soon())
      runs.at(-1)!.stuck = true
      const inFlight = p.request('k1', () => spec('k1'), call(i), soon())
      await Bun.sleep(5)
      runs.at(-1)!.crash()
      const e = await inFlight.catch((x) => x)
      expect(e).toBeInstanceOf(ProgramError)
      expect((e as ProgramError).code).toBe('stopped')
    }
    expect(looks).toEqual(['k1'])
    const e = await p.request('k1', () => spec('k1'), list(), soon()).catch((x) => x) as ProgramError
    expect(e.code).toBe('needs_look')
    expect(e.message).toContain('boom: it fell over')
    expect(runs.length).toBe(CRASH_LIMIT)
    p.reset('k1')
    expect((await p.request('k1', () => spec('k1'), list(), soon()))!.result).toBeDefined()
    await p.close()
  })

  test('the count cap: the least recently used program with no call in flight makes room; when every one is busy the start is refused for now', async () => {
    const { p, runs } = registry({ cap: 2 })
    await p.request('a', () => spec('a'), init, soon())
    await Bun.sleep(2)
    await p.request('b', () => spec('b'), init, soon())
    // c: a (used longest ago, idle) makes room
    await p.request('c', () => spec('c'), init, soon())
    expect(runs[0]!.stopped).toBe('made room for another program')
    expect(p.running().sort()).toEqual(['b', 'c'])
    // b and c each with a call in flight: d is refused, nothing stopped
    runs[1]!.stuck = true; runs[2]!.stuck = true
    const hold = [p.request('b', () => spec('b'), list(), { deadline: Date.now() + 3000 }), p.request('c', () => spec('c'), list(), { deadline: Date.now() + 3000 })]
    await Bun.sleep(5)
    const e = await p.request('d', () => spec('d'), init, soon()).catch((x) => x) as ProgramError
    expect(e.code).toBe('busy')
    expect(e.message).toBe('too many programs are working; try again in a minute')
    expect(p.running().sort()).toEqual(['b', 'c'])
    expect(runs.length).toBe(3)
    await p.close()
    await Promise.allSettled(hold)
  })

  test('a server whose budget holds no program (cap 0): one runs; a second waits for it in words while it works, then takes its place', async () => {
    const { p, runs } = registry({ cap: 0, delayMs: 200 })
    await p.request('z1', () => spec('z1'), init, soon())
    expect(runs.length).toBe(1)
    // z1 is working: z2 is refused for now, with the reason in words, and no mark on the connection
    const working = p.request('z1', () => spec('z1'), list(), soon())
    await Bun.sleep(20)
    const e = await p.request('z2', () => spec('z2'), init, soon()).catch((x) => x) as ProgramError
    expect(e).toBeInstanceOf(ProgramError)
    expect(e.code).toBe('no_room')
    expect(e.reason).toBeNull()
    expect(e.message).toContain('memory for only one program')
    expect(runs.length).toBe(1)
    await working
    // z1 is quiet now: z2 takes its place (z1 stops)
    await p.request('z2', () => spec('z2'), init, soon())
    expect(runs.length).toBe(2)
    expect(runs[0]!.stopped).toBe('made room for another program')
    await p.close()
  })

  test('a call for a program being stopped to make room waits for the stop, never gets the stopping process', async () => {
    const { p, runs } = registry({ cap: 0, stopMs: 200 })
    await p.request('a', () => spec('a'), init, soon())
    await p.request('a', () => spec('a'), { jsonrpc: '2.0', method: 'notifications/initialized' }, soon())
    const b = p.request('b', () => spec('b'), init, soon())
    await Bun.sleep(30)
    expect(runs[0]!.stopped).toBe('made room for another program')
    // a's process is being stopped: this call waits, then starts a again, and on a one-program server b is working
    // (starting): refused for now in words; never 'stopped', never written to the old process
    const written = runs[0]!.written.length
    const e = await p.request('a', () => spec('a'), list(), soon()).catch((x) => x) as ProgramError
    await b
    expect(e).toBeInstanceOf(ProgramError)
    expect(e.code).toBe('no_room')
    expect(runs[0]!.written.length).toBe(written)
    // once b is quiet, a takes its place again
    const again = await p.request('a', () => spec('a'), init, soon()) as { result?: unknown }
    expect(again.result).toBeDefined()
    expect(runs.length).toBe(3)
    await p.close()
  })

  test('two starts at the cap never share a victim nor go past the cap', async () => {
    const { p, runs } = registry({ cap: 1, stopMs: 150 })
    await p.request('a', () => spec('a'), init, soon())
    const [b, c] = await Promise.all([
      p.request('b', () => spec('b'), init, soon()).catch((x) => x),
      p.request('c', () => spec('c'), init, soon()).catch((x) => x),
    ])
    const live = runs.filter((r) => r.stopped === null)
    expect(live.length).toBe(1)
    expect([b, c].filter((x) => x instanceof ProgramError).map((x) => (x as ProgramError).code)).toEqual(['busy'])
    expect(runs.length).toBe(2)
    expect(runs.filter((r) => r.stopped === 'made room for another program').length).toBe(1)
    await p.close()
  })

  test('a stuck program: at most 4 calls run, 32 wait, the next is refused; a full buffer holds every write until it drained', async () => {
    const { p, runs } = registry()
    await p.request('s', () => spec('s'), init, soon())
    await p.request('s', () => spec('s'), { jsonrpc: '2.0', method: 'notifications/initialized' }, soon())
    const run = runs[0]!
    run.stuck = true
    const before = run.written.length
    const calls = Array.from({ length: MAX_IN_FLIGHT + MAX_WAITING }, (_, i) => p.request('s', () => spec('s'), call(i), { deadline: Date.now() + 20_000 }).catch((e) => e))
    await Bun.sleep(20)
    expect(p.state('s')).toMatchObject({ inFlight: MAX_IN_FLIGHT, waiting: MAX_WAITING })
    expect(run.written.length - before).toBe(MAX_IN_FLIGHT)
    const over = await p.request('s', () => spec('s'), call('x'), soon()).catch((e) => e) as ProgramError
    expect(over.code).toBe('full')
    // stopped: the calls in flight fail, the ones waiting start it again (a new process, initialize first)
    await p.stop('s', 'test')
    const ended = await Promise.all(calls)
    expect(ended.filter((e) => e instanceof ProgramError && e.code === 'stopped').length).toBe(MAX_IN_FLIGHT)
    expect(ended.filter((e) => !(e instanceof Error)).length).toBe(MAX_WAITING)
    expect(runs.length).toBe(2)
    // the buffer is full: after the next write nothing more is written until it drained
    const r2 = runs[1]!
    r2.full = true
    r2.stuck = true
    const w0 = r2.written.length
    const more = Array.from({ length: 3 }, (_, i) => p.request('s', () => spec('s'), call(100 + i), { deadline: Date.now() + 20_000 }).catch((e) => e))
    await Bun.sleep(20)
    expect(r2.written.length - w0).toBe(1)
    r2.full = false
    r2.drain()
    await Bun.sleep(20)
    expect(r2.written.length - w0).toBe(3)
    await p.close()
    await Promise.all(more)
  })

  test('a start the server\'s own setup stops (QA 2026-12-06: the forwarder\'s helper could not run): the reason in the log and to the AI, "unavailable", not the command\'s fault and no crash', async () => {
    const warned: { m: string; d?: object }[] = []
    let starts = 0
    const p = new Programs({
      start: async () => { starts++; throw new ConnectorServerError("the server cannot reach the program: a run unit cannot run /opt/trina/devenv/mycel-sandbox (exit 126: env: 'x': Permission denied): run install-srt.sh again") },
      cap: () => 6, sweepMs: 3_600_000, log: { warn: (m, d) => { warned.push({ m, d }) } },
    })
    for (let i = 0; i < CRASH_LIMIT + 1; i++) {
      const e = await p.request('s1', () => spec('s1'), init, soon()).catch((x) => x)
      expect(e).toBeInstanceOf(ProgramError)
      expect(e.code).toBe('server_setup')
      expect(e.reason).toBe('program_unavailable')
      expect(e.message).toContain('Permission denied')
      expect(e.message).toContain("not the command")
    }
    // never "needs a look" (that is for a program that crashes), and every try is in the log with its reason
    expect(starts).toBe(CRASH_LIMIT + 1)
    expect(warned).toHaveLength(CRASH_LIMIT + 1)
    expect(warned[0]).toMatchObject({ m: expect.stringContaining('did not start'), d: { name: 'P-s1', server: true, why: expect.stringContaining('exit 126') } })
    // a program that fails by itself is still start_failed, logged too
    const q = new Programs({ start: async () => { throw new Error('cannot reach the program\'s bridge: the run ended (npx: not found)') }, cap: () => 6, sweepMs: 3_600_000, log: { warn: (m, d) => { warned.push({ m, d }) } } })
    const e2 = await q.request('s2', () => spec('s2'), init, soon()).catch((x) => x)
    expect([e2.code, e2.reason]).toEqual(['start_failed', 'program_failed'])
    expect(warned.at(-1)).toMatchObject({ d: { server: false, why: expect.stringContaining('npx: not found') } })
    await p.close(); await q.close()
  })

  test('a connection no longer allowed (removed, switched off): the sweep stops its program', async () => {
    const { p, runs, setAllowed } = registry()
    await p.request('o', () => spec('o'), init, soon())
    setAllowed(false)
    expect(await p.sweep()).toEqual(['o'])
    expect(runs[0]!.stopped).toBe('turned off')
    await p.close()
  })

  test('a new command (another key): the old process stops, a new one starts', async () => {
    const { p, runs } = registry()
    await p.request('n', () => spec('n'), init, soon())
    await p.request('n', () => ({ ...spec('n'), key: 'k2' }), list(), soon())
    expect(runs.length).toBe(2)
    expect(runs[0]!.stopped).toBe('its command changed')
    await p.close()
  })

  test('a new key while another call is in flight: that call ends on the old process, which is swapped only once quiet', async () => {
    const { p, runs } = registry({ delayMs: 150 })
    await p.request('q', () => spec('q'), init, soon())
    await p.request('q', () => spec('q'), { jsonrpc: '2.0', method: 'notifications/initialized' }, soon())
    const long = p.request('q', () => spec('q'), call('long', 'slow'), soon())
    await Bun.sleep(10)
    // another call under a new key while `long` runs: the old process answers it too, nothing is stopped
    const other = p.request('q', () => ({ ...spec('q'), key: 'k2' }), call('o', 'other'), soon())
    expect(((await long) as { result: { content: { text: string }[] } }).result.content[0]!.text).toBe('echo: slow')
    expect(((await other) as { result: { content: { text: string }[] } }).result.content[0]!.text).toBe('echo: other')
    expect(runs.length).toBe(1)
    expect(runs[0]!.stopped).toBeNull()
    // quiet now: the next call swaps it (initialize again first)
    await p.request('q', () => ({ ...spec('q'), key: 'k2' }), list(), soon())
    expect(runs.length).toBe(2)
    expect(runs[0]!.stopped).toBe('its command changed')
    await p.close()
  })
})

// ---------------- the connection on the server ----------------
let A: CApp
let svc: Integrations
const starts: ProgramStart[] = []
let delayMs = 0
const SPEC = { adapter: 'mcp' as const, command: 'npx', args: ['-y', '@modelcontextprotocol/server-everything', '--token', { secret: 'TOKEN' }], env: ['API_KEY'], runsOn: 'server' as const }
const VALUES = { API_KEY: 'sk-unit-0123456789abcdef', TOKEN: 'tok-unit-fedcba9876543210' }
beforeAll(async () => {
  A = await makeCApp('connector-srt')
  svc = integrationsOf(A.ctx, { programs: { start: async (s) => { starts.push(s); return fakeRun({ hide: s.hide, delayMs }) }, cap: () => 6, problem: async () => '' } })
})
afterAll(async () => { await svc?.programs.close(); await A?.close() })
const viewer = (id: Person) => ({ id, role: (A.ctx.db.query('SELECT role FROM users WHERE id = ?').get(id) as { role: any }).role })

describe('a team program on the team server', () => {
  let team: Integration
  test('an admin adds it for everyone: started, its tools listed; the values never in its spec', async () => {
    team = await svc.createProgram(viewer('carol'), { name: 'Everything', spec: SPEC, scope: 'team', values: VALUES }, 'en')
    expect(team).toMatchObject({ kind: 'local', scope: 'team', status: 'connected', url: '', auth: 'none', hasSecret: true })
    expect(team.tools.map((t) => t.name)).toEqual(['echo', 'key'])
    expect(team.access).toEqual({ everyone: true, groups: [], users: [] })
    const st = starts.at(-1)!
    // the secret argument goes as SECRET_ARG with its value beside it (over the bridge's connection), never in args
    expect(st.spec.args).toEqual(['-y', '@modelcontextprotocol/server-everything', '--token', '@trina-secret-arg'])
    expect(st.spec.secretArgs).toEqual({ 3: VALUES.TOKEN })
    expect(st.spec.env).toEqual({ API_KEY: VALUES.API_KEY })
    expect(getRow(A.ctx.db, team.id)!.local_app).not.toContain(VALUES.API_KEY)
  })

  test('a member sees its name, its tools, "on the team server" and the command with ••••; no Remove', () => {
    const v = view(A.ctx.db, getRow(A.ctx.db, team.id)!, viewer('bob'), 'en')
    expect(v.canManage).toBe(false)
    expect(v.local).toMatchObject({ runsOn: 'server' })
    expect(localCommandLines(v.local!)).toEqual(['npx -y @modelcontextprotocol/server-everything --token ••••'])
    expect(JSON.stringify(v)).not.toContain(VALUES.TOKEN)
    expect(v.tools.map((t) => t.name)).toEqual(['echo', 'key'])
  })

  test('every member may use it, in their own turns, scheduled runs too; the switch turns it off for the team', () => {
    for (const u of ['alice', 'bob', 'dana'] as const) expect(mayUse(A.ctx.db, getRow(A.ctx.db, team.id)!, u)).toBe(true)
    expect(usable(A.ctx.db, 'bob').map((r) => r.id)).toContain(team.id)
    for (const scheduled of [false, true]) {
      const chat = A.chat('bob')
      const built = integrationToolProvider(A.ctx).build({ userId: 'bob', chatId: chat, turnId: A.turn('bob', chat), browser: false, scheduled })
      expect(built.tools.map((t) => t.name)).toContain('team_everything__echo')
      expect(built.prompt).toContain('a program that runs on the team server')
      expect(built.prompt).not.toContain('not a sub-agent')
    }
    setSetting(A.ctx.db, 'localApps', false)
    try {
      expect(offByTeam(A.ctx.db, getRow(A.ctx.db, team.id)!)).toBe(true)
      expect(mayUse(A.ctx.db, getRow(A.ctx.db, team.id)!, 'bob')).toBe(false)
    } finally { setSetting(A.ctx.db, 'localApps', true) }
  })

  test('the API engine, Claude Code and Codex all get its tools (the turn\'s tool set, extraTools)', () => {
    const chat = A.chat('alice')
    const built = integrationToolProvider(A.ctx).build({ userId: 'alice', chatId: chat, turnId: A.turn('alice', chat), browser: false, scheduled: false })
    const names = built.tools.map((t) => t.name)
    expect(names).toContain('team_everything__echo')
    // the API engine: its tool list is the tool set's (chat/turn.ts apiToolsOf(listedTools(toolSet)))
    expect(apiToolsOf(built.tools).map((t) => t.function.name)).toContain('team_everything__echo')
    // Claude Code: allowed through --mcp-config's team server
    const claude = buildClaudeLaunch({ turnId: 't', chatDir: '/tmp/c-conn-srt', token: 'k', systemPrompt: 's', message: 'm', sessionId: '11111111-1111-4111-8111-111111111111', resume: false, stash: null, maxTurns: 1, timeoutMs: 1, extraTools: names }, { bin: '/fake/claude-conn-srt', authMode: 'local-login', agentHome: '/a' }).args
    expect(claude[claude.indexOf('--allowedTools') + 1]!.split(',')).toContain(TEAM_TOOL_PREFIX + 'team_everything__echo')
    // Codex: enabled on mcp_servers.team
    const codex = codexArgs({ bin: '/x/codex', codexHome: '/x/h', agentHome: '/x/a', catalog: '/x/c.json', model: 'm', auth: 'managed' }, { extraTools: names })
    const enabled = codex.find((a) => a.startsWith('mcp_servers.team.enabled_tools='))!
    expect(JSON.parse(enabled.slice('mcp_servers.team.enabled_tools='.length))).toContain('team_everything__echo')
  })

  test('access for one person: only they (and nobody else, admins neither) use it', async () => {
    await svc.update(viewer('carol'), team.id, { access: { everyone: false, groups: [], users: ['bob'] } }, 'en')
    expect(mayUse(A.ctx.db, getRow(A.ctx.db, team.id)!, 'bob')).toBe(true)
    for (const u of ['alice', 'carol', 'dana'] as const) expect(mayUse(A.ctx.db, getRow(A.ctx.db, team.id)!, u)).toBe(false)
    await svc.update(viewer('carol'), team.id, { access: { everyone: true, groups: [], users: [] } }, 'en')
  })

  test('a rename, a tool switch, the write rule or access while a long call runs: the call ends, the process is not restarted', async () => {
    await svc.callTool(getRow(A.ctx.db, team.id)!, 'echo', { text: 'warm' })
    const n = starts.length
    delayMs = 300
    try {
      const long = svc.callTool(getRow(A.ctx.db, team.id)!, 'echo', { text: 'long' })
      await Bun.sleep(30)
      svc.setTool(viewer('carol'), team.id, 'key', false, 'en')
      await svc.update(viewer('carol'), team.id, { name: 'Everything again', notes: 'renamed while busy' }, 'en')
      expect(JSON.stringify(await long)).toContain('echo: long')
      expect(JSON.stringify(await svc.callTool(getRow(A.ctx.db, team.id)!, 'echo', { text: 'after' }))).toContain('echo: after')
      expect(starts.length).toBe(n)
      svc.setTool(viewer('carol'), team.id, 'key', true, 'en')
    } finally { delayMs = 0 }
  })

  test('Remove: the process stops and the connection goes', async () => {
    const chat = A.chat('alice')
    await svc.callTool(getRow(A.ctx.db, team.id)!, 'echo', { text: 'x' })
    expect(svc.programs.state(team.id).running).toBe(true)
    await svc.remove(viewer('carol'), team.id)
    expect(svc.programs.state(team.id).running).toBe(false)
    expect(getRow(A.ctx.db, team.id)).toBeNull()
    void chat
  })
})

describe('a team program needs a stepped-up sign-in', () => {
  test('an admin without step-up is refused (step_up_required) with no row; with it, added', async () => {
    const n = (A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n
    const e = await runManaging({ userId: 'carol', manage: false }, () => svc.createProgram(viewer('carol'), { name: 'No step', spec: { ...SPEC, args: ['-y', 'x'], env: [] }, scope: 'team', values: {} }, 'en')).catch((x) => x)
    expect(e?.status).toBe(403)
    expect(JSON.stringify(e)).toContain('step_up_required')
    expect((A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n).toBe(n)
    const ok = await runManaging({ userId: 'carol', manage: true }, () => svc.createProgram(viewer('carol'), { name: 'Stepped', spec: { ...SPEC, args: ['-y', 'x'], env: [] }, scope: 'team', values: {} }, 'en'))
    expect(ok.scope).toBe('team')
    await runManaging({ userId: 'carol', manage: true }, () => svc.remove(viewer('carol'), ok.id))
  })
})

describe('a member\'s own program on the team server', () => {
  test('only its owner uses it; a team program needs an owner or admin; a computer program is still the computer\'s', async () => {
    const mine = await svc.createProgram(viewer('alice'), { name: 'Mine', spec: { ...SPEC, args: ['-y', 'pkg'], env: [] }, scope: 'personal', values: {} }, 'en')
    expect(mine).toMatchObject({ scope: 'personal', status: 'connected', hasSecret: false })
    const row = getRow(A.ctx.db, mine.id)!
    expect(mayUse(A.ctx.db, row, 'alice')).toBe(true)
    for (const u of ['bob', 'carol', 'dana'] as const) expect(mayUse(A.ctx.db, row, u)).toBe(false)
    expect(usable(A.ctx.db, 'bob').map((r) => r.id)).not.toContain(mine.id)
    // a member asking for the team: refused (the role read from the database, not the caller's word)
    const e = await svc.createProgram({ id: 'alice', role: 'admin' }, { name: 'T', spec: SPEC, scope: 'team', values: VALUES }, 'en').catch((x) => x)
    expect(e.status ?? e.code).toBeDefined()
    expect(String(e.message)).toContain('Only an owner or admin')
    // a value missing: refused before anything starts
    const n = starts.length
    const missing = await svc.createProgram(viewer('alice'), { name: 'M', spec: SPEC, scope: 'personal', values: { API_KEY: 'x' } }, 'en').catch((x) => x)
    expect(JSON.stringify(missing)).toContain('TOKEN')
    expect(starts.length).toBe(n)
    await svc.remove(viewer('alice'), mine.id)
  })

  test('a server whose budget holds no program still adds one (it runs one at a time)', async () => {
    const small = integrationsOf(A.ctx, { programs: { start: async (s) => { starts.push(s); return fakeRun({ hide: s.hide }) }, cap: () => 0, problem: async () => '' } })
    try {
      const one = await small.createProgram(viewer('alice'), { name: 'Small server', spec: { ...SPEC, args: ['-y', 'x'], env: [] }, scope: 'personal', values: {} }, 'en')
      expect(one.status).toBe('connected')
      await small.remove(viewer('alice'), one.id)
    } finally { await small.programs.close() }
  })

  test('a program that never answers MCP\'s initialize is no connector: removed again, refused in words (not_a_connector)', async () => {
    // `npx skills add …` pasted as a connector: it runs its setup and exits (owner 2026-12-10). One that answers
    // initialize stays, even when it fails later (spokeMcp)
    const quits = integrationsOf(A.ctx, { programs: { start: async (s) => { const r = fakeRun({ hide: s.hide }); queueMicrotask(() => r.crash()); return r }, cap: () => 6, problem: async () => '' } })
    try {
      const before = (A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n
      const e = await quits.createProgram(viewer('alice'), { name: 'skills', spec: { ...SPEC, args: ['skills', 'add', 'acme/skills'], env: [] }, scope: 'personal', values: {} }, 'en').catch((x) => x)
      expect(e?.status).toBe(400)
      expect(e.extra.params).toEqual({ reason: 'not_a_connector' })
      expect(String(e.message)).toContain("skills isn't a connector")
      expect((A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n).toBe(before)
      expect(quits.programs.running()).toEqual([])
      // the delete is in the activity log with why
      const last = A.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'integration.delete' ORDER BY rowid DESC LIMIT 1").get() as { detail: string } | null
      expect(last?.detail ?? '').toContain('not_a_connector')
    } finally { await quits.programs.close() }
    svc = integrationsOf(A.ctx, { programs: { start: async (s) => { starts.push(s); return fakeRun({ hide: s.hide }) }, cap: () => 6, problem: async () => '' } })
    // one that answers: kept
    const ok = await svc.createProgram(viewer('alice'), { name: 'Answers', spec: { ...SPEC, args: ['-y', 'answers'], env: [] }, scope: 'personal', values: {} }, 'en')
    expect(ok.status).toBe('connected')
    await svc.remove(viewer('alice'), ok.id)
  })

  // review of #1372: only the program's own exit before initialize removes it; a failure that is not the program's keeps
  // the row with its reason, as before
  const count = () => (A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n
  test('the server\'s own setup refuses the start (bwrap): the program is kept with program_unavailable, never "not a connector"', async () => {
    const broken = integrationsOf(A.ctx, { programs: { start: async () => { throw new ConnectorServerError('bwrap: permission denied') }, cap: () => 6, problem: async () => '' } })
    try {
      const made = await broken.createProgram(viewer('alice'), { name: 'Real server', spec: { ...SPEC, args: ['-y', 'real-server'], env: [] }, scope: 'personal', values: {} }, 'en')
      expect(made.status).toBe('error')
      expect(getRow(A.ctx.db, made.id)?.last_error).toBe('program_unavailable')
      await broken.remove(viewer('alice'), made.id)
    } finally { await broken.programs.close() }
  })

  test('the program cap is full (no_room): the new program is kept, not removed', async () => {
    const runs: FakeRun[] = []
    const full = integrationsOf(A.ctx, { programs: { start: async (s) => { const r = fakeRun({ hide: s.hide }); runs.push(r); return r }, cap: () => 0, problem: async () => '' } })
    try {
      const holder = await full.createProgram(viewer('alice'), { name: 'Holder', spec: { ...SPEC, args: ['-y', 'holder'], env: [] }, scope: 'personal', values: {} }, 'en')
      expect(holder.status).toBe('connected')
      // a call in flight on the only program that fits: the next start is refused for now
      runs[0]!.stuck = true
      const long = full.callTool(getRow(A.ctx.db, holder.id)!, 'echo', { text: 'slow' }).catch(() => null)
      await Bun.sleep(20)
      const before = count()
      const second = await full.createProgram(viewer('alice'), { name: 'Second', spec: { ...SPEC, args: ['-y', 'second'], env: [] }, scope: 'personal', values: {} }, 'en')
      expect(second.status).not.toBe('connected')
      expect(count()).toBe(before + 1)
      await full.programs.stop(holder.id, 'test')
      await long
      await full.remove(viewer('alice'), second.id)
      await full.remove(viewer('alice'), holder.id)
    } finally { await full.programs.close() }
  })

  test('a program that exits with its stderr naming a key may be a real server on a wrong key: kept with its reason', async () => {
    const keyed = integrationsOf(A.ctx, { programs: { start: async (s) => { const r = fakeRun({ hide: s.hide, stderr: 'Error: API_KEY is not set (get a token at example.com)' }); queueMicrotask(() => r.crash()); return r }, cap: () => 6, problem: async () => '' } })
    try {
      const made = await keyed.createProgram(viewer('alice'), { name: 'Needs key', spec: { ...SPEC, args: ['-y', 'needs-key'], env: [] }, scope: 'personal', values: {} }, 'en')
      expect(made.status).toBe('error')
      expect(getRow(A.ctx.db, made.id)).not.toBeNull()
      await keyed.remove(viewer('alice'), made.id)
    } finally { await keyed.programs.close() }
    svc = integrationsOf(A.ctx, { programs: { start: async (s) => { starts.push(s); return fakeRun({ hide: s.hide }) }, cap: () => 6, problem: async () => '' } })
  })

  test('keyProblem: only the command\'s own setting names or clear words of a key problem, never a bare token or login', () => {
    for (const t of ['Run x auth login first', 'run `higgsfield auth login` first', 'SyntaxError: Unexpected token \'<\'', 'Please sign in at https://x.example', 'Logging in…', 'auth required', 'skills added: 3', '',
      'added 401 packages in 3s', 'found foo@1.403.0', 'npm warn deprecated bar@2.401.1', 'HIGGS_MODE must be set', 'MY_TOKEN_FILE was read'])
      expect(keyProblem(t, [])).toBe(false)
    for (const t of ['Error: Invalid API key', 'HTTP 401', '403 Forbidden', 'Unauthorized', 'missing token', 'invalid key provided', 'expired credentials',
      'Error: OPENAI_API_KEY environment variable is required', 'Missing required environment variable GITHUB_PERSONAL_ACCESS_TOKEN',
      'STRIPE_SECRET is empty', 'token is missing', 'Key is invalid', 'credentials are expired', 'Authentication failed', 'Not authenticated',
      '{"error":{"code":"invalid_api_key"}}', 'HTTP/1.1 401 Unauthorized', 'status: 403', 'request failed with status code 401', 'got 403 forbidden'])
      expect(keyProblem(t, [])).toBe(true)
    // the command's own setting or secret name, as a whole word
    expect(keyProblem('HIGGS_TOKEN must be set', ['HIGGS_TOKEN'])).toBe(true)
    expect(keyProblem('MY_HIGGS_TOKEN_OLD is unused', ['HIGGS_TOKEN'])).toBe(false)
    // a name ending in a key word counts without being one of the command's own names; any other name does not
    expect(keyProblem('HIGGS_TOKEN must be set', [])).toBe(true)
    expect(keyProblem('HIGGS_MODE must be set', [])).toBe(false)
  })

  test('a setup command that says "Run x auth login first" and exits is still removed; one naming its own setting is kept', async () => {
    let said = ''
    const quits = integrationsOf(A.ctx, { programs: { start: async (s) => { const r = fakeRun({ hide: s.hide, stderr: said }); queueMicrotask(() => r.crash()); return r }, cap: () => 6, problem: async () => '' } })
    try {
      said = 'Run x auth login first'
      const before = count()
      const e = await quits.createProgram(viewer('alice'), { name: 'x', spec: { ...SPEC, args: ['x', 'setup'], env: [] }, scope: 'personal', values: {} }, 'en').catch((x) => x)
      expect(e?.extra?.params).toEqual({ reason: 'not_a_connector' })
      expect(count()).toBe(before)
      said = 'Error: HIGGS_TOKEN must be set'
      const kept = await quits.createProgram(viewer('alice'), { name: 'Own setting', spec: { ...SPEC, args: ['-y', 'own-setting'], env: ['HIGGS_TOKEN'] }, scope: 'personal', values: { HIGGS_TOKEN: 'hg-unit-0123456789' } }, 'en')
      expect(kept.status).toBe('error')
      expect(getRow(A.ctx.db, kept.id)).not.toBeNull()
      await quits.remove(viewer('alice'), kept.id)
    } finally { await quits.programs.close() }
    svc = integrationsOf(A.ctx, { programs: { start: async (s) => { starts.push(s); return fakeRun({ hide: s.hide }) }, cap: () => 6, problem: async () => '' } })
  })

  test('a server that cannot run programs refuses the program in words, with no row', async () => {
    const other = integrationsOf(A.ctx, { programs: { start: async () => fakeRun(), cap: () => 6, problem: async () => 'bwrap is missing' } })
    const before = (A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n
    const e = await other.createProgram(viewer('alice'), { name: 'X', spec: { ...SPEC, args: [], env: [] }, scope: 'personal', values: {} }, 'en').catch((x) => x)
    expect(String(e.message)).toContain("This server can't run programs")
    expect((A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n).toBe(before)
    svc = integrationsOf(A.ctx, { programs: { start: async (s) => { starts.push(s); return fakeRun({ hide: s.hide }) }, cap: () => 6, problem: async () => '' } })
  })
})

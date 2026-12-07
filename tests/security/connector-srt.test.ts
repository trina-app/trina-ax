// Programs on the team server as connectors: who may add and use one, and where its secrets never go
// (docs/decisions/20261206-paste-connect.md; the plan docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md PR-3).
// The real stdio bridge and a real stdio MCP program run under a fake srt system (bash, no sandbox: the sandbox lines
// are tests/linux/srt-connector.ts), through the service, the registry and the turn's tools.
//   - a member's team scope is refused when it is added (the role read from the database), with no row and no start;
//   - a secret (an env value and a secret argument) is absent from every argv, the run's arguments file, the step's
//     result (the connection's redactor), the activity log, the stderr tail, the realtime events, the server log and
//     every table of the database;
//   - a member's own program is not usable by another member, in a turn, a scheduled run or a sub-agent;
//   - a team program follows its access rule in scheduled runs and sub-agents too;
//   - the team's switch off and Remove stop the process (Remove also deletes its home).
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Integration } from '@mycel/shared/api'
import { integrationsOf, type Integrations } from '../../server/src/integrations/connections/service'
import { integrationToolProvider } from '../../server/src/integrations/connections/tools'
import { getRow, mayUse, usable } from '../../server/src/integrations/connections/store'
import { startConnector, type ConnectorRun } from '../../server/src/devenv/srt/stdio'
import { connectorPaths, devenvPaths } from '../../server/src/devenv/srt/config'
import { setSrtSystem } from '../../server/src/devenv/srt/runner'
import { setSetting } from '../../server/src/admin/settings'
import { TurnFiles } from '../../server/src/files/service'
import type { TurnTool, TurnToolContext } from '../../server/src/services'
import { makeCApp, type CApp, type Person } from '../lib/c-app'
import { BRIDGE, fakeSystem, writeProgram } from '../lib/connector-fakes'

setDefaultTimeout(60_000)
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-srt-sec-'))
const BASE = path.join(ROOT, 'base')
fs.mkdirSync(path.join(BASE, 'team'), { recursive: true })
const PROGRAM = writeProgram(ROOT)
const KEY = `sk-sec-${crypto.randomBytes(12).toString('hex')}`
const TOKEN = `tok-sec-${crypto.randomBytes(12).toString('hex')}`
const SPEC = { adapter: 'mcp' as const, command: process.execPath, args: [PROGRAM, '--token', { secret: 'TOKEN' }], env: ['API_KEY'], runsOn: 'server' as const }

let A: CApp
let svc: Integrations
let sys: ReturnType<typeof fakeSystem>
const runs: ConnectorRun[] = []
const logs: string[] = []
beforeAll(async () => {
  A = await makeCApp('connector-srt-security')
  // every line the server logs from here on
  const log = A.ctx.log as unknown as Record<string, (...a: unknown[]) => void>
  for (const k of ['debug', 'info', 'warn', 'error']) { const f = log[k]!.bind(log); log[k] = (...a: unknown[]) => { logs.push(JSON.stringify(a)); f(...a) } }
  sys = fakeSystem(BASE)
  setSrtSystem(sys, { base: BASE })
  svc = integrationsOf(A.ctx, { programs: {
    start: async (s) => {
      const run = await startConnector({ base: BASE, id: 'mycel', teamRoot: path.join(BASE, 'team'), system: sys, platform: 'linux', denyHosts: ['team.example.com'], denyAddrs: ['203.0.113.7'], hide: s.hide, bridge: { node: process.execPath, script: BRIDGE }, startMs: 20_000 }, s.spec)
      runs.push(run)
      return run
    },
    cap: () => 6, problem: async () => '',
  } })
})
afterAll(async () => { await svc?.programs.close(); setSrtSystem(null); await A?.close(); fs.rmSync(ROOT, { recursive: true, force: true }) })

const viewer = (id: Person) => ({ id, role: (A.ctx.db.query('SELECT role FROM users WHERE id = ?').get(id) as { role: any }).role })
const rows = () => (A.ctx.db.query('SELECT count(*) AS n FROM integrations').get() as { n: number }).n

/** a turn's tools for `user` (scheduled or not), and a call as the main AI or as a sub-agent */
function turn(user: Person, o: { scheduled?: boolean } = {}) {
  const chat = A.chat(user)
  const turnId = A.turn(user, chat)
  const built = integrationToolProvider(A.ctx).build({ userId: user, chatId: chat, turnId, browser: false, scheduled: !!o.scheduled })
  const tools = new Map(built.tools.map((t) => [t.name, t as TurnTool]))
  const tcOf = (sub: boolean): TurnToolContext => {
    const main = new TurnFiles()
    const files = { user: A.ctx.files.principal(user), turnId, files: sub ? main.forAgent('helper') : main } as TurnToolContext['files']
    files.person = { locale: 'en', async confirm() { return true }, *turnUrls() {} }
    files.confirmWidening = async () => null
    return { turnId, chatId: chat, userId: user, messageId: 'm', locale: 'en', signal: new AbortController().signal, files }
  }
  const call = async (name: string, args: unknown, sub = false) => {
    const t = tools.get(name)
    if (!t) return null
    const r = await t.call(args, tcOf(sub))
    return { text: r.content.map((c) => (c.type === 'text' ? c.text : '')).join(''), isError: !!r.isError }
  }
  return { names: [...tools.keys()], prompt: built.prompt, call }
}

let mine: Integration
let team: Integration

describe('adding', () => {
  test('a member cannot add a program for the team: refused at once, with no row and nothing started', async () => {
    const n = rows(), started = sys.commands.length
    for (const claimed of ['member', 'admin', 'owner'] as const) {
      const e = await svc.createProgram({ id: 'bob', role: claimed }, { name: 'Team one', spec: SPEC, scope: 'team', values: { API_KEY: KEY, TOKEN } }, 'en').catch((x) => x)
      expect(e?.status).toBe(403)
    }
    expect(rows()).toBe(n)
    expect(sys.commands.length).toBe(started)
  })

  test('a member adds their own: it starts through the real bridge, its tools are listed', async () => {
    mine = await svc.createProgram(viewer('alice'), { name: 'Keyed', spec: SPEC, scope: 'personal', values: { API_KEY: KEY, TOKEN } }, 'en')
    expect(mine).toMatchObject({ status: 'connected', scope: 'personal' })
    expect(mine.tools.map((t) => t.name)).toEqual(['echo', 'key'])
  })
})

describe('secrets', () => {
  test('never in an argv: the bridge\'s command holds the placeholder; the run\'s arguments file is gone once it is up', () => {
    expect(sys.commands.length).toBeGreaterThan(0)
    for (const c of sys.commands) { expect(c).not.toContain(KEY); expect(c).not.toContain(TOKEN) }
    expect(sys.commands.at(-1)).toContain('@trina-secret-arg')
    expect(fs.readdirSync(devenvPaths(BASE).run).filter((f) => f.endsWith('.args'))).toEqual([])
  })

  test('the program has them (env and argument, in its own sandbox); the step\'s result shows them hidden', async () => {
    const t = turn('alice')
    const r = await t.call('my_keyed__key', {})
    expect(r!.isError).toBe(false)
    expect(r!.text).toContain('my key is ')
    expect(r!.text).not.toContain(KEY)
    expect(r!.text).not.toContain(TOKEN)
    expect(r!.text).toContain('--token')
  })

  test('the stderr tail goes through the connection\'s redactor', () => {
    const tail = runs.at(-1)!.stderrTail()
    expect(tail).toContain('program up, key=')
    expect(tail).not.toContain(KEY)
    expect(tail).not.toContain(TOKEN)
  })

  test('absent from the activity log, the realtime events, the server log and every table of the database', () => {
    const audit = JSON.stringify(A.ctx.db.query('SELECT * FROM audit_log').all())
    const events = JSON.stringify(A.hub.events)
    const log = logs.join('\n')
    for (const [where, text] of [['audit', audit], ['events', events], ['log', log]] as const) {
      expect({ where, key: text.includes(KEY), token: text.includes(TOKEN) }).toEqual({ where, key: false, token: false })
    }
    const tables = (A.ctx.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name)
    for (const name of tables) {
      const all = JSON.stringify(A.ctx.db.query(`SELECT * FROM "${name}"`).all())
      expect({ name, key: all.includes(KEY), token: all.includes(TOKEN) }).toEqual({ name, key: false, token: false })
    }
  })
})

describe('scope', () => {
  test('a member\'s own program is not usable by another member: not listed, not callable, not in a scheduled run or a sub-agent', async () => {
    const row = getRow(A.ctx.db, mine.id)!
    for (const u of ['bob', 'carol', 'dana'] as const) {
      expect(mayUse(A.ctx.db, row, u)).toBe(false)
      expect(usable(A.ctx.db, u).map((r) => r.id)).not.toContain(mine.id)
      expect(() => svc.forCall(u, mine.id)).toThrow()
      for (const scheduled of [false, true]) expect(turn(u, { scheduled }).names.some((n) => n.startsWith('my_keyed__'))).toBe(false)
    }
    // its owner: in a scheduled run and a sub-agent too (a personal MCP connection on the server)
    const t = turn('alice', { scheduled: true })
    expect(t.names).toContain('my_keyed__echo')
    expect((await t.call('my_keyed__echo', { text: 'sub' }, true))!.text).toContain('echo: sub')
  })

  test('a team program follows its access rule in turns, scheduled runs and sub-agents', async () => {
    team = await svc.createProgram(viewer('carol'), { name: 'Shared', spec: { ...SPEC, args: [PROGRAM], env: [] }, scope: 'team', values: {}, access: { everyone: false, groups: [], users: ['bob'] } }, 'en')
    expect(team).toMatchObject({ status: 'connected', scope: 'team' })
    for (const scheduled of [false, true]) {
      const b = turn('bob', { scheduled })
      expect(b.names).toContain('team_shared__echo')
      expect((await b.call('team_shared__echo', { text: 'ok' }, true))!.text).toContain('echo: ok')
      for (const u of ['alice', 'erin', 'carol'] as const) expect(turn(u, { scheduled }).names).not.toContain('team_shared__echo')
    }
    expect(() => svc.forCall('erin', team.id)).toThrow()
  })
})

describe('stopping', () => {
  test('the team\'s switch off stops the process; it is not used while off', async () => {
    expect(svc.programs.state(team.id).running).toBe(true)
    setSetting(A.ctx.db, 'localApps', false)
    try {
      expect(await svc.programs.sweep()).toContain(team.id)
      expect(svc.programs.state(team.id).running).toBe(false)
      expect(turn('bob').names).not.toContain('team_shared__echo')
    } finally { setSetting(A.ctx.db, 'localApps', true) }
  })

  test('Remove: the process stops, its home goes, its sealed values with the row', async () => {
    await turn('alice').call('my_keyed__echo', { text: 'x' })
    expect(svc.programs.state(mine.id).running).toBe(true)
    const home = connectorPaths(BASE, mine.id).home
    expect(fs.existsSync(home)).toBe(true)
    const live = sys.live.size
    await svc.remove(viewer('alice'), mine.id)
    expect(svc.programs.state(mine.id).running).toBe(false)
    expect(sys.live.size).toBe(live - 1)
    expect(fs.existsSync(home)).toBe(false)
    expect(getRow(A.ctx.db, mine.id)).toBeNull()
    await svc.remove(viewer('carol'), team.id)
  })
})

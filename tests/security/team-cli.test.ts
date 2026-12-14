// A team CLI tool's real token (docs/AGENTS/plan/20261211-0010-team-cli-run.md scope 1-3) never leaves the sealed row
// and the proxy's memory: it is not in the run's argv (the srt argv and the run unit's arguments file), its environment,
// any file the run or the server wrote while it ran (settings, policy, the proxy's request log, the output files, the
// home and work folders), the audit rows, the server log, or the database's plain text (the integrations row,
// team_cli_tools, the whole database file). A fake srt system plays srt-tool.mjs's side: it takes the token over the
// handoff socket and lets the real filterFor decide two requests, logging to the run's request log as the real one does.
// Each value is looked for as it is and in its usual encodings (hiddenValues).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { createLogger } from '../../server/src/log'
import { srtArgv, unitArgs } from '../../server/src/devenv/srt/config'
import type { SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'
import { catalogEntry, pins, toolPolicy } from '../../server/src/devenv/team-cli/catalog'
import { binOf, teamToolPaths } from '../../server/src/devenv/team-cli/install'
import { hiddenValues, runTool, type ToolRunContext } from '../../server/src/devenv/team-cli/run'
import { addTool, setInstalled } from '../../server/src/devenv/team-cli/store'
import { integrationsOf, type Integrations } from '../../server/src/integrations/connections/service'
import { makeCApp, type CApp } from '../lib/c-app'
// @ts-expect-error a plain .mjs module (installed next to srt's cli.js); bun imports it
import { filterFor, takeToken } from '../../scripts/dev-env/srt/srt-tool.mjs'

// team tools run only while the team's dev environment is in force (run.ts teamToolsOn): the server's flag here, the
// team's default setting (on)
process.env.MYCEL_DEV_ENV = '1'

const TOKEN = 'ghp_SECTESTrealtoken0123456789abcdefghij'
const SECRETS = hiddenValues(TOKEN, '')

const walk = (d: string): string[] => {
  const out: string[] = []
  const w = (x: string) => { let names: string[] = []; try { names = fs.readdirSync(x) } catch { return } for (const n of names) { const p = path.join(x, n); const st = fs.lstatSync(p); if (st.isDirectory()) w(p); else if (st.isFile()) out.push(p) } }
  w(d)
  return out
}
/** the names of `parts` (or files) that hold any encoding of the token */
const holders = (parts: [string, string | Buffer][]) => parts.filter(([, v]) => SECRETS.some((s) => (typeof v === 'string' ? v.includes(s) : v.includes(Buffer.from(s))))).map(([n]) => n)

describe('a team CLI tool token stays sealed', () => {
  let A: CApp
  let svc: Integrations
  let rowId = ''
  const logs: string[] = []
  const spawns: SpawnSpec[] = []
  /** every file under the data and team folders while the run ran (after the handoff), with its contents */
  const during: [string, Buffer][] = []
  const argvs: string[] = []

  beforeAll(async () => {
    A = await makeCApp('team-cli-sec')
    A.ctx.log = createLogger({ level: 'debug', name: 'test', sink: (l) => logs.push(l) })
    svc = integrationsOf(A.ctx)
    addTool(A.ctx.db, { catalogId: 'gh', by: 'dana' })
    rowId = svc.createCliToolRow('dana', { toolId: 'gh', name: 'GitHub CLI', tokenEnv: 'GH_TOKEN', token: TOKEN })
    A.ctx.db.query('UPDATE team_cli_tools SET integration_id = ? WHERE catalog_id = ?').run(rowId, 'gh')
    setInstalled(A.ctx.db, 'gh', { version: pins().gh!.version, sizeBytes: 1 })
  })
  afterAll(async () => { await A.close() })

  const system: SrtSystem = {
    async spawn(s: SpawnSpec) {
      spawns.push(s)
      // the argv the server would run, and the run unit's arguments file (systemd path) it would write
      argvs.push(JSON.stringify(srtArgv(s)), unitArgs({ cwd: s.cwd, env: s.env, stdoutFile: s.stdoutFile, stderrFile: s.stderrFile, exitFile: s.exitFile, argv: srtArgv(s) }))
      let resolve!: (v: { code: number | null; signal: string | null }) => void
      const exited = new Promise<{ code: number | null; signal: string | null }>((r) => { resolve = r })
      void takeToken(s.env.TRINA_TOOL_SOCK!, s.env.TRINA_TOOL_KEY_SHA256!, 5000).then(async (token: string) => {
        // srt-tool.mjs's proxy: the real filter, logging to the run's request log
        const policy = JSON.parse(fs.readFileSync(s.env.TRINA_TOOL_POLICY!, 'utf8'))
        const log = (l: string) => fs.appendFileSync(s.env.TRINA_TOOL_LOG!, l + '\n')
        const f = filterFor(policy, token, log)
        const at = (t: string) => ({ target: { host: 'api.github.com', port: 443 }, requestTarget: t, scheme: 'https' })
        const ok = await f(new Request('https://api.github.com/repos/o/r/pulls', { headers: { authorization: `Bearer ${s.env.GH_TOKEN}` } }), at('/repos/o/r/pulls'))
        await f(new Request('https://api.github.com/graphql/', { method: 'POST', body: '{"query":"mutation { a }"}', headers: { 'content-type': 'application/json' } }), at('/graphql/'))
        // a refused call whose path holds the token (the AI pasted it into an argument): its log line goes to the
        // caller and the audit only with the token hidden (re-review of #1381)
        await f(new Request(`https://api.github.com/gists/${token}`, { method: 'POST', body: '{}' }), at(`/gists/${token}`))
        // the tool: only ever the fake token; it writes to its home and work folders and to its output
        fs.writeFileSync(path.join(s.env.HOME!, 'hosts.yml'), `oauth_token: ${s.env.GH_TOKEN}\n`)
        fs.writeFileSync(path.join(s.cwd, 'out.txt'), 'listed\n')
        fs.writeFileSync(s.stdoutFile, `#1 a pull request\n${ok.action}\n`)
        fs.writeFileSync(s.stderrFile, 'warning: none\n')
        for (const p of [...walk(A.data), ...walk(A.team)]) { try { during.push([p, fs.readFileSync(p)]) } catch {} }
        fs.writeFileSync(s.exitFile, '0\n')
        resolve({ code: 0, signal: null })
      }, () => resolve({ code: 2, signal: null }))
      return { pid: 1, exited }
    },
    stop: async () => {}, unit: async () => ({ state: '', result: '', memoryBytes: null }), units: async () => [], forget: async () => {},
    oomKills: () => null, cpuUsec: () => null, procs: () => [], selfTest: async () => '',
  } as unknown as SrtSystem

  test('one run, then every place the token could have gone', async () => {
    const ctx: ToolRunContext = { db: A.ctx.db, base: path.join(A.data, 'tc'), id: 'mycel', teamRoot: A.team, system, platform: 'linux-x64', token: (id, env) => svc.cliToken(id, env), timeoutMs: 5000 }
    const pin = pins().gh!
    const bin = path.join(teamToolPaths(ctx.base).version('gh', pin.version), binOf(catalogEntry('gh')!, pin, 'linux-x64'))
    fs.mkdirSync(path.dirname(bin), { recursive: true }); fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 })
    const r = await runTool(ctx, { userId: 'alice', tool: 'gh', args: ['pr', 'list', '-R', 'o/r'] })
    expect(r.ok).toBe(true)
    expect(r.stdout).toContain('allow')
    expect(r.blocked!.some((l) => l.includes('/gists/'))).toBe(true)
    expect(JSON.stringify(r.blocked)).not.toContain(TOKEN)
    // a refused run: its audit row holds no token either
    expect((await runTool(ctx, { userId: 'alice', tool: 'gh', args: ['api', TOKEN] })).refused).toBeTruthy()

    const s = spawns[0]!
    // the files of the run existed while it ran (settings, policy, request log, output, home, work) and the filter
    // logged both decisions
    const names = during.map(([p]) => path.relative(A.data, p))
    for (const want of ['h/policy.json', 'h/log', 'h/out', 'h/err', 'home/hosts.yml', 'work/out.txt']) expect(names.some((n) => n.endsWith(want)), want).toBe(true)
    expect(names.some((n) => n.endsWith(`${path.basename(s.settingsFile)}`))).toBe(true)
    const reqLog = during.find(([p]) => p.endsWith('/h/log'))![1].toString()
    expect(reqLog).toContain('GET api.github.com /repos/o/r/pulls inject')
    expect(reqLog).toContain('POST api.github.com /graphql/ deny')

    const audit = (A.ctx.db.query('SELECT action, target, detail FROM audit_log').all() as { action: string; target: string; detail: string }[])
    expect(audit.some((a) => a.action === 'team_cli.run')).toBe(true)
    expect(audit.some((a) => a.action === 'team_cli.token_add')).toBe(true)
    A.ctx.db.query('PRAGMA wal_checkpoint(TRUNCATE)').run()
    const dbFiles = fs.readdirSync(A.data).filter((n) => n.startsWith('app.db')).map((n) => path.join(A.data, n))
    const parts: [string, string | Buffer][] = [
      ...spawns.map((x, i) => [`argv ${i}`, x.command] as [string, string]),
      ...argvs.map((x, i) => [`unit args ${i}`, x] as [string, string]),
      ...spawns.map((x, i) => [`env ${i}`, JSON.stringify(x.env)] as [string, string]),
      ['server environment', JSON.stringify(process.env)],
      ...during.map(([p, b]) => [`file ${path.relative(A.data, p)}`, b] as [string, Buffer]),
      ...[...walk(A.data), ...walk(A.team)].filter((p) => !dbFiles.includes(p)).map((p) => [`file after ${path.relative(A.data, p)}`, fs.readFileSync(p)] as [string, Buffer]),
      ['audit', JSON.stringify(audit)],
      ['server log', logs.join('\n')],
      ['integrations row', JSON.stringify(A.ctx.db.query('SELECT * FROM integrations WHERE id = ?').get(rowId))],
      ['team_cli_tools', JSON.stringify(A.ctx.db.query('SELECT * FROM team_cli_tools').all())],
      ...dbFiles.map((p) => [`database ${path.basename(p)}`, fs.readFileSync(p)] as [string, Buffer]),
      ['result', JSON.stringify(r)],
    ]
    expect(holders(parts)).toEqual([])
    // and the check itself finds it where it is: the unsealed value
    expect(holders([['unsealed', svc.cliToken(rowId, 'GH_TOKEN') ?? '']])).toEqual(['unsealed'])
    // the run's files are gone after it
    expect(walk(path.join(ctx.base, 'devenv', 'tr'))).toEqual([])
  })
})
